import { Effect, Schedule } from 'effect'
import type { MemexServicesCredential } from '@app/common/features/memex-services/contracts'
import { Logic } from '@app/common/features/core/logic/logic'
import type { BackendLogicProps } from '../../core/logic/types'
import type {
    OpenRouterBillingContext,
    OpenRouterChatBillingGateway,
    OpenRouterChatOptions,
    OpenRouterChatModelConfig,
    OpenRouterMemexServicesCredentials,
    OpenRouterUsageMetadata,
    OpenRouterProxyChatOptions,
    OpenRouterDecisionOptions,
    OpenRouterDecisionResult,
    ChatSearchNeedDecision,
    SearchRewriteResult,
} from '../types'
import type {
    OpenRouterModelSummary,
    OpenRouterModelCatalogEntry,
} from '@app/common/features/ai-chat/types'
import { OpenRouterDecisionTransportError } from '../types'
import { createOpenRouterChatModelConfig } from '~/utils/open-router-model-config'
import type { TypeSafeQuestions } from '../../typesafe/services/types'
import {
    shouldRetryWithFallback,
    shouldRetryWithRequiredReasoning,
    type ChatRetryPolicy,
} from './chat-retry-policy'
import {
    isTransientTransportError,
    OPENROUTER_CHAT_TRANSPORT_MAX_ATTEMPTS,
} from './transport-retry'
import {
    BillingDispatchPlugin,
    type DispatchResult,
    type ProviderDispatch,
} from './billing-dispatch-plugin'

export { createOpenRouterChatModelConfig, OpenRouterDecisionTransportError }

type ChatDispatch<T> = (params: {
    modelId: string
    apiKey?: string
    forceRequiredReasoning: boolean
}) => Effect.Effect<DispatchResult<T>, unknown>

type OpenRouterChatLogicDeps = BackendLogicProps<never, 'openRouterChat'> & {
    billingGateway?: OpenRouterChatBillingGateway
    memexServicesCredentials?: OpenRouterMemexServicesCredentials
}

export class OpenRouterChatLogic extends Logic<
    OpenRouterChatLogicDeps,
    Record<string, never>,
    never,
    { billingDispatch: BillingDispatchPlugin }
> {
    constructor(deps: OpenRouterChatLogicDeps) {
        super({
            deps,
            initialState: {},
            plugins: {
                billingDispatch: ({ billingGateway }) =>
                    new BillingDispatchPlugin({ billingGateway }),
            },
        })
    }

    createBillingAwareModelConfig(
        autoModel: string,
        billingContext: OpenRouterBillingContext,
        options?: { fallback?: string | false },
    ): OpenRouterChatModelConfig {
        if (
            billingContext.billingScope === 'user_action' &&
            billingContext.modelSelection.kind === 'custom'
        ) {
            return createOpenRouterChatModelConfig(
                billingContext.modelSelection.modelId,
                { fallback: false },
            )
        }
        return createOpenRouterChatModelConfig(autoModel, options)
    }

    private dispatchWithBilling<T>(params: {
        options: { billingContext?: OpenRouterBillingContext }
        modelId: string
        configuredApiKey?: string
        dispatch: (apiKey?: string) => Effect.Effect<DispatchResult<T>, unknown>
    }): Effect.Effect<T, unknown> {
        return Effect.gen({ self: this }, function* () {
            const isAvailable = yield* this.supportsChat()
            const providerDispatch = yield* Effect.tryPromise({
                try: () =>
                    this.plugins.billingDispatch.beginDispatch({
                        options: params.options,
                        modelId: params.modelId,
                    }),
                catch: (error) => error,
            })
            const result = yield* Effect.gen({ self: this }, function* () {
                const apiKey = yield* Effect.try({
                    try: () =>
                        this.plugins.billingDispatch.resolveDispatchApiKey(
                            providerDispatch,
                            params.configuredApiKey,
                            isAvailable,
                        ),
                    catch: (error) => error,
                })
                return yield* params.dispatch(apiKey)
            }).pipe(
                Effect.tapError((error) =>
                    Effect.tryPromise({
                        try: () =>
                            this.plugins.billingDispatch.failDispatch(
                                providerDispatch,
                                error,
                            ),
                        catch: (failError) => failError,
                    }),
                ),
            )
            return result.value
        })
    }

    private executeChat<T>(params: {
        options: OpenRouterChatOptions
        configuredApiKey?: string
        retryPolicy: ChatRetryPolicy
        dispatch: ChatDispatch<T>
    }): Effect.Effect<T, unknown> {
        const { options } = params
        const models = options.disableFallback
            ? [options.model.primary]
            : [options.model.primary, options.model.fallback]

        const withTransportRetry = (
            modelId: string,
            forceRequiredReasoning: boolean,
        ) =>
            this.dispatchWithBilling({
                options,
                modelId,
                configuredApiKey: params.configuredApiKey,
                dispatch: (apiKey) =>
                    params.dispatch({
                        modelId,
                        apiKey,
                        forceRequiredReasoning,
                    }),
            }).pipe(
                Effect.retry({
                    while: params.retryPolicy.isTransientTransportError,
                    times: params.retryPolicy.maximumTransportAttempts - 1,
                    schedule: Schedule.exponential('1 seconds'),
                }),
            )

        const forModel = (modelId: string) =>
            withTransportRetry(modelId, false).pipe(
                Effect.catch((error) =>
                    params.retryPolicy.shouldRetryWithRequiredReasoning({
                        error,
                        modelId,
                    })
                        ? withTransportRetry(modelId, true)
                        : Effect.fail(error),
                ),
            )

        return models.length > 1
            ? forModel(models[0]).pipe(
                  Effect.catch((error) =>
                      shouldRetryWithFallback(error)
                          ? forModel(models[1])
                          : Effect.fail(error),
                  ),
              )
            : forModel(models[0])
    }

    private async *executeStreamChat(params: {
        options: OpenRouterChatOptions
        configuredApiKey?: string
        shouldRetryWithRequiredReasoning(input: {
            error: unknown
            modelId: string
        }): boolean
        dispatch(input: {
            modelId: string
            apiKey?: string
            forceRequiredReasoning: boolean
        }): Promise<
            AsyncGenerator<string, OpenRouterUsageMetadata | undefined, unknown>
        >
    }): AsyncGenerator<string, OpenRouterUsageMetadata | undefined, unknown> {
        const { options } = params
        const models = options.disableFallback
            ? [options.model.primary]
            : [options.model.primary, options.model.fallback]
        let lastError: unknown

        for (
            let modelAttempt = 0;
            modelAttempt < models.length;
            modelAttempt++
        ) {
            const modelId = models[modelAttempt]
            let forceRequiredReasoning = false

            while (true) {
                let yieldedContent = false
                let providerDispatch: ProviderDispatch | null = null
                try {
                    providerDispatch =
                        await this.plugins.billingDispatch.beginDispatch({
                            options,
                            modelId,
                        })
                    const stream = await params.dispatch({
                        modelId,
                        apiKey: this.plugins.billingDispatch.resolveDispatchApiKey(
                            providerDispatch,
                            params.configuredApiKey,
                            this.hasApiKey(),
                        ),
                        forceRequiredReasoning,
                    })
                    let next = await stream.next()
                    try {
                        while (!next.done) {
                            yieldedContent = true
                            yield next.value
                            next = await stream.next()
                        }
                    } finally {
                        if (!next.done) await stream.return(undefined)
                    }
                    return next.value
                } catch (error) {
                    await this.plugins.billingDispatch.failDispatch(
                        providerDispatch,
                        error,
                    )
                    lastError = error
                    if (
                        !forceRequiredReasoning &&
                        !yieldedContent &&
                        params.shouldRetryWithRequiredReasoning({
                            error,
                            modelId,
                        })
                    ) {
                        forceRequiredReasoning = true
                        continue
                    }
                    if (
                        modelAttempt === 0 &&
                        !yieldedContent &&
                        shouldRetryWithFallback(error)
                    ) {
                        break
                    }
                    throw error
                }
            }
        }

        throw lastError
    }

    hasApiKey(): boolean {
        return this.deps.services.openRouterChat.hasApiKey()
    }

    supportsChat(): Effect.Effect<boolean, unknown> {
        return Effect.gen({ self: this }, function* () {
            const serviceSupports =
                yield* this.deps.services.openRouterChat.supportsChat()
            if (serviceSupports) return true
            if (!this.deps.memexServicesCredentials) return false
            return (
                (yield* this.deps.memexServicesCredentials.readCredentialKind()) !==
                null
            )
        })
    }

    private readMemexServicesCredential(
        apiKey?: string,
    ): Effect.Effect<MemexServicesCredential | null | undefined, unknown> {
        if (apiKey || this.hasApiKey() || !this.deps.memexServicesCredentials) {
            return Effect.succeed(undefined)
        }
        return this.deps.memexServicesCredentials.readCredential()
    }

    chat(options: OpenRouterChatOptions): Effect.Effect<
        {
            content: string
            usage?: OpenRouterUsageMetadata
            reasoning?: boolean
            providerGenerationId?: string
            modelId?: string
        },
        unknown
    > {
        return this.executeChat({
            options,
            configuredApiKey: options.apiKey,
            retryPolicy: {
                maximumTransportAttempts:
                    OPENROUTER_CHAT_TRANSPORT_MAX_ATTEMPTS,
                isTransientTransportError,
                shouldRetryWithRequiredReasoning: ({ error, modelId }) =>
                    shouldRetryWithRequiredReasoning({
                        error,
                        options,
                        modelId,
                    }),
            },
            dispatch: ({ modelId, apiKey, forceRequiredReasoning }) =>
                Effect.gen({ self: this }, function* () {
                    const memexServicesCredential =
                        yield* this.readMemexServicesCredential(apiKey)
                    const result =
                        yield* this.deps.services.openRouterChat.chat({
                            ...options,
                            apiKey,
                            memexServicesCredential,
                            model: {
                                primary: modelId,
                                fallback: modelId,
                            },
                            reasoning: forceRequiredReasoning
                                ? true
                                : options.reasoning,
                        })
                    return {
                        value: result,
                        providerGenerationId: result.providerGenerationId,
                        usage: result.usage,
                    }
                }),
        })
    }

    evaluateDecisions<const Q extends TypeSafeQuestions>(
        options: OpenRouterDecisionOptions<Q>,
    ): Effect.Effect<OpenRouterDecisionResult<Q>, unknown> {
        const service = this.deps.services.openRouterChat
        if (!service.evaluateDecisions) {
            return Effect.fail(
                new OpenRouterDecisionTransportError(
                    new Error('OpenRouter decisions are unavailable'),
                ),
            )
        }
        const evaluate = service.evaluateDecisions.bind(service)
        return this.dispatchWithBilling({
            options,
            modelId: options.model,
            configuredApiKey: options.apiKey,
            dispatch: (apiKey) =>
                Effect.gen({ self: this }, function* () {
                    const memexServicesCredential =
                        yield* this.readMemexServicesCredential(apiKey)
                    const decision = yield* evaluate({
                        ...options,
                        apiKey,
                        memexServicesCredential,
                    }).pipe(
                        Effect.mapError(
                            (error) =>
                                new OpenRouterDecisionTransportError(error),
                        ),
                    )
                    return {
                        value: decision,
                        usage: decision.usage,
                        providerGenerationId: decision.providerGenerationId,
                    }
                }),
        })
    }

    async *streamChat(
        options: OpenRouterChatOptions,
    ): AsyncGenerator<string, OpenRouterUsageMetadata | undefined, unknown> {
        const stream = this.executeStreamChat({
            options,
            configuredApiKey: options.apiKey,
            shouldRetryWithRequiredReasoning: ({ error, modelId }) =>
                shouldRetryWithRequiredReasoning({
                    error,
                    options,
                    modelId,
                }),
            dispatch: ({ modelId, apiKey, forceRequiredReasoning }) =>
                this.deps.services.openRouterChat.openChatStream
                    ? this.deps.services.openRouterChat.openChatStream({
                          ...options,
                          apiKey,
                          model: {
                              primary: modelId,
                              fallback: modelId,
                          },
                          reasoning: forceRequiredReasoning
                              ? true
                              : options.reasoning,
                      })
                    : Promise.resolve(
                          this.deps.services.openRouterChat.streamChat({
                              ...options,
                              apiKey,
                              model: {
                                  primary: modelId,
                                  fallback: modelId,
                              },
                              reasoning: forceRequiredReasoning
                                  ? true
                                  : options.reasoning,
                          }),
                      ),
        })
        return yield* stream
    }

    openChatStream(
        options: OpenRouterChatOptions,
    ): Promise<
        AsyncGenerator<string, OpenRouterUsageMetadata | undefined, unknown>
    > {
        return Promise.resolve(this.streamChat(options))
    }

    proxyChatCompletions(
        options: OpenRouterProxyChatOptions,
    ): Promise<Response> {
        const service = this.deps.services.openRouterChat
        if (!service.proxyChatCompletions) {
            throw new Error('OpenRouter proxy chat is not available')
        }
        return service.proxyChatCompletions(options)
    }

    listModels(options?: {
        apiKey?: string
        signal?: AbortSignal
    }): Promise<OpenRouterModelSummary[]> {
        return this.deps.services.openRouterChat.listModels(options)
    }

    listModelCatalogEntries(options?: {
        apiKey?: string
        signal?: AbortSignal
        sort?: 'most-popular' | 'top-weekly'
    }): Promise<OpenRouterModelCatalogEntry[]> {
        const service = this.deps.services.openRouterChat
        return service.listModelCatalogEntries
            ? service.listModelCatalogEntries(options)
            : Promise.resolve([])
    }

    private withCredential<T>(
        run: (
            credential: MemexServicesCredential | null | undefined,
        ) => Effect.Effect<T, unknown>,
    ): Effect.Effect<T, unknown> {
        return Effect.gen({ self: this }, function* () {
            const credential = yield* this.readMemexServicesCredential()
            return yield* run(credential)
        })
    }

    evaluateChatSearchNeed(
        input: {
            question: string
            recentMessages: Array<{ role: string; content: string }>
            existingReferenceCount: number
        },
        billingContext: OpenRouterBillingContext,
    ): Effect.Effect<ChatSearchNeedDecision, unknown> {
        return this.withCredential((credential) =>
            this.deps.services.openRouterChat.evaluateChatSearchNeed(
                input,
                billingContext,
                credential,
            ),
        )
    }

    planChatSearchQueries(
        query: string,
        billingContext: OpenRouterBillingContext,
    ): Effect.Effect<string[], unknown> {
        return this.withCredential((credential) =>
            this.deps.services.openRouterChat.planChatSearchQueries(
                query,
                billingContext,
                credential,
            ),
        )
    }

    rewriteSearchQuery(
        query: string,
        billingContext: OpenRouterBillingContext,
    ): Effect.Effect<SearchRewriteResult, unknown> {
        return this.withCredential((credential) =>
            this.deps.services.openRouterChat.rewriteSearchQuery(
                query,
                billingContext,
                credential,
            ),
        )
    }

    translateQuery(
        query: string,
        billingContext: OpenRouterBillingContext,
    ): Effect.Effect<string, unknown> {
        return this.withCredential((credential) =>
            this.deps.services.openRouterChat.translateQuery(
                query,
                billingContext,
                credential,
            ),
        )
    }
}
