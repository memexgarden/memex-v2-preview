import { Effect, Schedule } from 'effect'
import type { MemexServicesCredential } from '@app/common/features/memex-services/contracts'
import { Logic } from '@app/common/features/core/logic/logic'
import type { BackendLogicProps } from '../../core/logic/types'
import type {
    OpenRouterBillingContext,
    OpenRouterChatBillingGateway,
    OpenRouterMemexServicesCredentials,
} from '../types'
import {
    BillingDispatchPlugin,
    type DispatchResult,
} from './billing-dispatch-plugin'
import { isTransientTransportError } from './transport-retry'

type OpenRouterEmbeddingLogicDeps = BackendLogicProps<
    never,
    'openRouterEmbeddings'
> & {
    billingGateway?: OpenRouterChatBillingGateway
    memexServicesCredentials?: OpenRouterMemexServicesCredentials
}

const EMBEDDING_MAX_ATTEMPTS = 3

export class OpenRouterEmbeddingLogic extends Logic<
    OpenRouterEmbeddingLogicDeps,
    Record<string, never>,
    never,
    { billingDispatch: BillingDispatchPlugin }
> {
    constructor(deps: OpenRouterEmbeddingLogicDeps) {
        super({
            deps,
            initialState: {},
            plugins: {
                billingDispatch: ({ billingGateway }) =>
                    new BillingDispatchPlugin({ billingGateway }),
            },
        })
    }

    private executeEmbed<T>(
        billingContext: OpenRouterBillingContext,
        dispatch: (
            apiKey?: string,
        ) => Effect.Effect<DispatchResult<T>, unknown>,
    ): Effect.Effect<T, unknown> {
        const attempt = Effect.gen({ self: this }, function* () {
            const isAvailable = yield* this.supportsEmbeddings()
            const providerDispatch = yield* Effect.tryPromise({
                try: () =>
                    this.plugins.billingDispatch.beginDispatch({
                        options: { billingContext },
                        modelId: 'embedding',
                        enforceSelectedModel: false,
                    }),
                catch: (error) => error,
            })
            const result = yield* Effect.gen({ self: this }, function* () {
                const apiKey = yield* Effect.try({
                    try: () =>
                        this.plugins.billingDispatch.resolveDispatchApiKey(
                            providerDispatch,
                            undefined,
                            isAvailable,
                        ),
                    catch: (error) => error,
                })
                return yield* dispatch(apiKey)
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

        // Retry transient transport failures such as DNS failures,
        // connection errors, and timeouts.
        return attempt.pipe(
            Effect.retry({
                while: isTransientTransportError,
                times: EMBEDDING_MAX_ATTEMPTS - 1,
                schedule: Schedule.exponential('1 seconds'),
            }),
        )
    }

    supportsEmbeddings(): Effect.Effect<boolean, unknown> {
        return Effect.gen({ self: this }, function* () {
            const serviceSupports =
                yield* this.deps.services.openRouterEmbeddings.supportsEmbeddings()
            if (serviceSupports) return true
            if (!this.deps.memexServicesCredentials) return false
            return (
                (yield* this.deps.memexServicesCredentials.readCredentialKind()) !==
                null
            )
        })
    }

    // Only a dispatch without an OpenRouter key spends Memex credits, so only
    // that one reads the credential.
    private readMemexServicesCredential(
        apiKey: string | undefined,
    ): Effect.Effect<MemexServicesCredential | null | undefined, unknown> {
        if (
            apiKey ||
            this.deps.services.openRouterEmbeddings.hasApiKey() ||
            !this.deps.memexServicesCredentials
        ) {
            return Effect.succeed(undefined)
        }
        return this.deps.memexServicesCredentials.readCredential()
    }

    generateEmbedding(
        text: string,
        billingContext: OpenRouterBillingContext,
    ): Effect.Effect<number[], unknown> {
        return this.executeEmbed(billingContext, (apiKey) =>
            Effect.gen({ self: this }, function* () {
                const credential =
                    yield* this.readMemexServicesCredential(apiKey)
                return yield* this.deps.services.openRouterEmbeddings.generateEmbedding(
                    text,
                    apiKey,
                    credential,
                )
            }),
        )
    }

    generateEmbeddings(
        texts: string[],
        billingContext: OpenRouterBillingContext,
    ): Effect.Effect<number[][], unknown> {
        return this.executeEmbed(billingContext, (apiKey) =>
            Effect.gen({ self: this }, function* () {
                const credential =
                    yield* this.readMemexServicesCredential(apiKey)
                return yield* this.deps.services.openRouterEmbeddings.generateEmbeddings(
                    texts,
                    apiKey,
                    credential,
                )
            }),
        )
    }

    generateImageEmbedding(
        imageUrl: string,
        billingContext: OpenRouterBillingContext,
    ): Effect.Effect<number[], unknown> {
        return this.executeEmbed(billingContext, (apiKey) =>
            Effect.gen({ self: this }, function* () {
                const credential =
                    yield* this.readMemexServicesCredential(apiKey)
                return yield* this.deps.services.openRouterEmbeddings.generateImageEmbedding(
                    imageUrl,
                    apiKey,
                    credential,
                )
            }),
        )
    }
}
