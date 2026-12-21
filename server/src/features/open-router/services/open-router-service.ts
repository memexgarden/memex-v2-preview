import { Effect } from 'effect'
import type { MemexServicesCredential } from '@app/common/features/memex-services/contracts'
import type {
    OpenRouterModelCatalogEntry,
    OpenRouterModelSummary,
} from '@app/common/features/ai-chat/types'
import { createOpenRouterChatModelConfig } from '~/utils/open-router-model-config'
import type { TypeSafeQuestions } from '../../typesafe/services/types'
import type { MemexServicesOpenRouter } from '../../memex-services/services/create-memex-services-client'
import {
    InvalidSearchRewriteResponseError,
    parseChatSearchNeedResponse,
    parseChatSearchPlannerResponse,
    parseSearchRewriteResponse,
} from './chat-response-parsers'
import {
    isOpenRouterModelsApiRecord,
    mapOpenRouterModelCatalogEntry,
} from './model-catalog-mapper'
import { postOpenRouter } from './post-open-router'
import { parseTypeSafeResponse } from '../../typesafe/services/evaluation/types'
import { SEARCH_REWRITE_SYSTEM_PROMPT } from './search-rewrite-prompt'
import type {
    ChatSearchNeedDecision,
    OpenRouterBillingContext,
    OpenRouterChatOptions,
    OpenRouterChatServiceInterface,
    OpenRouterDecisionOptions,
    OpenRouterDecisionResult,
    OpenRouterMessage,
    OpenRouterProviderRouting,
    OpenRouterProxyChatOptions,
    OpenRouterUsageMetadata,
    SearchRewriteResult,
} from '../types'
import {
    OpenRouterApiError,
    QUERY_REWRITE_FALLBACK_MODEL,
    resolveQueryRewriteModel,
    SEARCH_REWRITE_SEED,
} from '../types'

import {
    createRequestAbortController,
    DEFAULT_OPEN_ROUTER_REQUEST_TIMEOUT_MS,
} from './request-abort-controller'
import {
    assertOpenRouterResponseOk,
    getOpenRouterErrorMessage,
    type OpenRouterErrorPayload,
} from './response-error'

export type {
    ChatSearchNeedDecision,
    OpenRouterBillingContext,
    OpenRouterBillingDispatch,
    OpenRouterChatBillingGateway,
    OpenRouterChatModelConfig,
    OpenRouterChatOptions,
    OpenRouterDecisionOptions,
    OpenRouterDecisionResult,
    OpenRouterEmbeddingDispatchResult,
    OpenRouterMessage,
    OpenRouterProviderRouting,
    OpenRouterProxyChatOptions,
    OpenRouterServiceInterface,
    OpenRouterUsageMetadata,
    SearchRewriteFallbackInfo,
    SearchRewriteResult,
    StreamChatResult,
} from '../types'
export {
    OpenRouterApiError,
    QUERY_REWRITE_MODEL,
    QUERY_REWRITE_FALLBACK_MODEL,
    resolveQueryRewriteModel,
    SEARCH_REWRITE_PARSER_VERSION,
    SEARCH_REWRITE_PROMPT_VERSION,
    SEARCH_REWRITE_SCHEMA_VERSION,
    SEARCH_REWRITE_SEED,
} from '../types'
export { createOpenRouterChatModelConfig, InvalidSearchRewriteResponseError }

const QWEN_37_FLASH_MODEL = 'qwen/qwen3.7-flash'
const CHAT_SEARCH_PLANNER_MODEL = QWEN_37_FLASH_MODEL
const SEARCH_REWRITE_TIMEOUT_MS = 2_500
const SEARCH_REWRITE_FALLBACK_TIMEOUT_MS = 1_500
const OPENROUTER_CHAT_TRANSPORT_MAX_ATTEMPTS = 3
const OPENROUTER_CHAT_TRANSPORT_RETRY_BASE_DELAY_MS = 1_000

const CHAT_SEARCH_PLANNER_SYSTEM_PROMPT = `You are planning search queries for a user's private Memex library so an AI assistant can answer the user's question using saved sources.

Return ONLY a valid JSON object in the format {"queries":["query 1","query 2"]}.

Rules:
- Return 1 to 4 queries only.
- Use 1 query when the request is already specific enough.
- Use multiple queries only when that is likely to improve recall by covering distinct phrasings, entities, or sub-questions.
- Keep each query concise, literal, and faithful to the user's request.
- Do not use boolean operators, filters, or explanations.
- Do not add facts that are not implied by the user's request.
- Prefer noun phrases, names, and topic terms over conversational filler.
- If the user asks for a comparison or relationship, queries may target each side separately plus the relationship.

Examples:
- {"question":"what did i save about pgvector hybrid search?"} => {"queries":["pgvector hybrid search"]}
- {"question":"what do my saved items say about b2b sales cold outreach?"} => {"queries":["b2b sales cold outreach","cold outreach","b2b cold email"]}
- {"question":"summarize what i have on revenuecat webhooks and ios purchases"} => {"queries":["revenuecat webhooks ios purchases","revenuecat webhooks","ios purchases revenuecat"]}
- {"question":"compare my notes on content marketing and paid ads"} => {"queries":["content marketing","paid ads","content marketing paid ads"]}`

const CHAT_SEARCH_NEED_SYSTEM_PROMPT = `You decide whether an AI chat follow-up can be answered from the material already attached in the current thread, or whether the system should search the user's Memex library for more sources first.

Return ONLY a valid JSON object in the format {"action":"reuse-existing"} or {"action":"search"}.
You may also include an optional short "rationale" string.

Rules:
- "reuse-existing" means the user is asking a deeper follow-up about the same already-attached material.
- "search" means the current thread context is likely insufficient and more saved sources should be fetched first.
- Prefer "reuse-existing" for elaboration, summarization, comparison, explanation, quoting, or drilling deeper into "this", "that", "these sources", or already-discussed material.
- Prefer "search" when the user asks for more examples, more sources, what else they saved, introduces a new entity/topic/timeframe, or asks something that likely exceeds the current referenced material.
- If the current thread has no existing references, choose "search".
- Be conservative about extra retrieval. Do not choose "search" unless more sources are likely needed.

Examples:
- {"question":"go deeper on the second source","existingReferenceCount":3} => {"action":"reuse-existing"}
- {"question":"compare these notes with what else i saved about pgvector","existingReferenceCount":2} => {"action":"search"}
- {"question":"what else do i have on startup pricing?","existingReferenceCount":4} => {"action":"search"}
- {"question":"summarize the argument from these sources","existingReferenceCount":2} => {"action":"reuse-existing"}
- {"question":"what did i save about revenuecat webhooks?","existingReferenceCount":0} => {"action":"search"}`

type OpenRouterChatStreamPayload = OpenRouterErrorPayload & {
    id?: string
    model?: string
    choices?: Array<{
        delta?: {
            content?: unknown
            refusal?: unknown
        }
        message?: {
            content?: unknown
        }
    }>
    usage?: OpenRouterUsageMetadata
}

type OpenRouterReasoningConfig = {
    enabled?: boolean
    effort?: 'none' | 'low' | 'medium' | 'high'
    exclude?: boolean
}

function modelRequiresReasoning(model: string): boolean {
    return model.trim().toLowerCase().startsWith('openai/gpt-oss')
}

function buildMinimumReasoningConfig(
    options: OpenRouterChatOptions,
): OpenRouterReasoningConfig {
    return {
        enabled: true,
        effort: options.reasoningEffort ?? 'low',
    }
}

function buildReasoningConfig(
    options: OpenRouterChatOptions,
    model: string,
    retryOptions?: {
        forceRequiredReasoning?: boolean
    },
): OpenRouterReasoningConfig {
    if (options.reasoning) {
        return {
            enabled: true,
            ...(options.reasoningEffort
                ? { effort: options.reasoningEffort }
                : {}),
        }
    }

    if (retryOptions?.forceRequiredReasoning || modelRequiresReasoning(model)) {
        return buildMinimumReasoningConfig(options)
    }

    return { effort: 'none', exclude: true }
}

function buildChatCompletionBody(options: {
    model: string
    messages: OpenRouterMessage[]
    provider?: OpenRouterProviderRouting
    stream: boolean
    reasoning: ReturnType<typeof buildReasoningConfig>
    temperature?: number
    topP?: number
    seed?: number
    maxTokens?: number
    responseFormat?: OpenRouterChatOptions['responseFormat']
}): Record<string, unknown> {
    return {
        model: options.model,
        messages: options.messages,
        ...(options.provider ? { provider: options.provider } : {}),
        stream: options.stream,
        reasoning: options.reasoning,
        ...(typeof options.temperature === 'number'
            ? { temperature: options.temperature }
            : {}),
        ...(typeof options.topP === 'number' ? { top_p: options.topP } : {}),
        ...(typeof options.seed === 'number' ? { seed: options.seed } : {}),
        ...(typeof options.maxTokens === 'number'
            ? { max_tokens: options.maxTokens }
            : {}),
        ...(options.responseFormat
            ? { response_format: options.responseFormat }
            : {}),
    }
}

function getOpenRouterApiErrorSearchText(error: OpenRouterApiError): string {
    return [error.message, error.body].join('\n').toLowerCase()
}

function getOpenRouterChatTransportRetryDelayMs(attempt: number): number {
    return (
        OPENROUTER_CHAT_TRANSPORT_RETRY_BASE_DELAY_MS * Math.pow(2, attempt - 1)
    )
}

async function waitForOpenRouterChatTransportRetry(
    attempt: number,
): Promise<void> {
    await new Promise((resolve) =>
        setTimeout(resolve, getOpenRouterChatTransportRetryDelayMs(attempt)),
    )
}

function hasTransientOpenRouterTransportCode(error: unknown): boolean {
    if (!error || typeof error !== 'object') {
        return false
    }

    const record = error as {
        cause?: unknown
        code?: unknown
        errors?: unknown
    }
    const code = typeof record.code === 'string' ? record.code : undefined
    if (
        code === 'ETIMEDOUT' ||
        code === 'ECONNRESET' ||
        code === 'ECONNREFUSED' ||
        code === 'EAI_AGAIN' ||
        code === 'ENETUNREACH' ||
        code === 'EHOSTUNREACH'
    ) {
        return true
    }

    if (hasTransientOpenRouterTransportCode(record.cause)) {
        return true
    }

    if (Array.isArray(record.errors)) {
        return record.errors.some(hasTransientOpenRouterTransportCode)
    }

    return false
}

function isTransientOpenRouterChatTransportError(error: unknown): boolean {
    if (!(error instanceof Error) || error instanceof OpenRouterApiError) {
        return false
    }
    if (error.name === 'AbortError') {
        return false
    }

    return (
        (error instanceof TypeError &&
            error.message.toLowerCase().includes('fetch failed')) ||
        hasTransientOpenRouterTransportCode(error)
    )
}

function shouldRetryOpenRouterChatWithRequiredReasoning(
    error: unknown,
    options: OpenRouterChatOptions,
    model: string,
): boolean {
    if (options.reasoning || modelRequiresReasoning(model)) {
        return false
    }
    if (!(error instanceof OpenRouterApiError)) {
        return false
    }

    const searchText = getOpenRouterApiErrorSearchText(error)
    return (
        searchText.includes('reasoning is mandatory') &&
        searchText.includes('cannot be disabled')
    )
}

function extractOpenRouterTextContent(value: unknown): string {
    if (typeof value === 'string') {
        return value
    }

    if (!Array.isArray(value)) {
        return ''
    }

    return value
        .map((part) => {
            if (typeof part === 'string') {
                return part
            }

            if (!part || typeof part !== 'object') {
                return ''
            }

            const record = part as Record<string, unknown>
            if (typeof record.text === 'string') {
                return record.text
            }

            if (typeof record.content === 'string') {
                return record.content
            }

            return ''
        })
        .join('')
}

function shouldAttemptSearchRewriteFallback(
    error: unknown,
    primaryModel: string,
): boolean {
    if (primaryModel === QUERY_REWRITE_FALLBACK_MODEL) {
        return false
    }
    if (
        error instanceof Error &&
        error.message.includes('OpenRouter API key is required')
    ) {
        return false
    }
    if (
        error instanceof OpenRouterApiError &&
        (error.status === 401 || error.status === 402 || error.status === 403)
    ) {
        return false
    }
    return true
}

export class OpenRouterService implements OpenRouterChatServiceInterface {
    constructor(
        private config: {
            apiKey: string
            chatCompletionsUrl?: string
            decisionsUrl?: string
            requestTimeoutMs?: number
            queryRewriteModel?: string
            /** Calls paid with Memex credits, for an instance without its own key. */
            memexServices?: MemexServicesOpenRouter
        },
    ) {}

    hasApiKey(): boolean {
        return Boolean(this.config.apiKey)
    }

    supportsChat(): Effect.Effect<boolean, never> {
        return Effect.succeed(this.hasApiKey())
    }

    evaluateDecisions<const Q extends TypeSafeQuestions>(
        options: OpenRouterDecisionOptions<Q>,
    ): Effect.Effect<OpenRouterDecisionResult<Q>, unknown> {
        const apiKey = options.apiKey || this.config.apiKey
        const { memexServices, decisionsUrl, requestTimeoutMs } = this.config
        return Effect.acquireUseRelease(
            Effect.sync(() =>
                createRequestAbortController(
                    options.signal,
                    options.timeoutMs ?? requestTimeoutMs,
                ),
            ),
            (request) =>
                Effect.gen(function* () {
                    const response = yield* postOpenRouter({
                        memexServices,
                        memexServicesCredential:
                            options.memexServicesCredential,
                        url:
                            decisionsUrl ||
                            'https://openrouter.ai/api/alpha/decisions',
                        path: 'alpha/decisions',
                        apiKey,
                        body: {
                            model: options.model,
                            state: options.state,
                            questions: options.questions,
                        },
                        signal: request.signal,
                    })
                    if (!response.ok) {
                        if (response.body) {
                            yield* Effect.tryPromise({
                                try: () => response.body!.cancel(),
                                catch: (error) => error,
                            })
                        }
                        return yield* Effect.fail(
                            new OpenRouterApiError(
                                `OpenRouter decision failed (HTTP ${response.status})`,
                                response.status,
                                '',
                            ),
                        )
                    }
                    const payload: unknown = yield* Effect.tryPromise({
                        try: () => response.json(),
                        catch: (error) => error,
                    })
                    yield* Effect.try({
                        try: () => request.signal.throwIfAborted(),
                        catch: (error) => error,
                    })
                    const metadata = payload as {
                        id?: unknown
                        model?: unknown
                        answers?: unknown
                        usage?: {
                            input_tokens?: unknown
                            output_tokens?: unknown
                            prompt_tokens?: unknown
                            completion_tokens?: unknown
                        }
                    }
                    const inputTokens =
                        metadata.usage?.prompt_tokens ??
                        metadata.usage?.input_tokens
                    const outputTokens =
                        metadata.usage?.completion_tokens ??
                        metadata.usage?.output_tokens
                    const evaluation = yield* Effect.try({
                        try: () =>
                            parseTypeSafeResponse(
                                {
                                    ...metadata,
                                    usage: {
                                        input_tokens: inputTokens,
                                        output_tokens: outputTokens,
                                    },
                                },
                                options.questions,
                            ),
                        catch: (error) => error,
                    })
                    const usage =
                        typeof inputTokens === 'number' &&
                        typeof outputTokens === 'number'
                            ? {
                                  prompt_tokens: inputTokens,
                                  completion_tokens: outputTokens,
                                  total_tokens: inputTokens + outputTokens,
                              }
                            : undefined
                    return {
                        evaluation,
                        usage,
                        providerGenerationId:
                            typeof metadata.id === 'string'
                                ? metadata.id
                                : undefined,
                    }
                }),
            (request) => Effect.sync(() => request.cleanup()),
        )
    }

    private getChatCompletionsUrl(): string {
        return (
            this.config.chatCompletionsUrl ||
            'https://openrouter.ai/api/v1/chat/completions'
        )
    }

    async proxyChatCompletions(
        options: OpenRouterProxyChatOptions,
    ): Promise<Response> {
        const apiKey = options.apiKey || this.config.apiKey
        if (!apiKey) {
            throw new Error('OpenRouter API key is required')
        }

        return fetch(this.getChatCompletionsUrl(), {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${apiKey}`,
                'Content-Type': 'application/json',
                'HTTP-Referer': 'https://memex.garden',
                'X-Title': 'Memex',
            },
            body: JSON.stringify(options.body),
            signal: options.signal,
        })
    }

    private fetchChatCompletion(options: {
        apiKey?: string
        model: string
        messages: OpenRouterMessage[]
        headers: Record<string, string>
        provider?: OpenRouterProviderRouting
        stream: boolean
        reasoning: ReturnType<typeof buildReasoningConfig>
        temperature?: number
        topP?: number
        seed?: number
        maxTokens?: number
        responseFormat?: OpenRouterChatOptions['responseFormat']
        signal?: AbortSignal
        memexServicesCredential?: MemexServicesCredential | null
    }): Effect.Effect<Response, unknown> {
        return postOpenRouter({
            memexServices: this.config.memexServices,
            memexServicesCredential: options.memexServicesCredential,
            url: this.getChatCompletionsUrl(),
            path: 'v1/chat/completions',
            apiKey: options.apiKey,
            headers: options.headers,
            body: buildChatCompletionBody(options),
            signal: options.signal,
        })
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
        const apiKey = options.apiKey || this.config.apiKey
        const { messages, headers = {}, provider, signal, timeoutMs } = options
        const effectiveTimeoutMs =
            timeoutMs ??
            this.config.requestTimeoutMs ??
            DEFAULT_OPEN_ROUTER_REQUEST_TIMEOUT_MS
        const fetchChatCompletion = this.fetchChatCompletion.bind(this)

        return Effect.acquireUseRelease(
            Effect.sync(() =>
                createRequestAbortController(signal, effectiveTimeoutMs),
            ),
            (requestAbortController) =>
                Effect.gen(function* () {
                    const modelId = options.model.primary
                    const response = yield* fetchChatCompletion({
                        apiKey,
                        model: modelId,
                        messages,
                        headers,
                        provider,
                        stream: false,
                        reasoning: buildReasoningConfig(options, modelId),
                        temperature: options.temperature,
                        topP: options.topP,
                        seed: options.seed,
                        maxTokens: options.maxTokens,
                        responseFormat: options.responseFormat,
                        signal: requestAbortController.signal,
                        memexServicesCredential:
                            options.memexServicesCredential,
                    })

                    yield* Effect.tryPromise({
                        try: () => assertOpenRouterResponseOk(response),
                        catch: (error) => error,
                    })

                    const data = yield* Effect.tryPromise({
                        try: () =>
                            response.json() as Promise<{
                                id?: string
                                model?: string
                                choices?: Array<{
                                    message?: { content?: string }
                                }>
                                usage?: OpenRouterUsageMetadata
                            }>,
                        catch: (error) => error,
                    })
                    return {
                        content: data.choices?.[0]?.message?.content || '',
                        usage: data.usage,
                        providerGenerationId: data.id,
                        modelId: data.model,
                    }
                }),
            (requestAbortController) =>
                Effect.sync(() => requestAbortController.cleanup()),
        )
    }

    async openChatStream(
        options: OpenRouterChatOptions,
    ): Promise<
        AsyncGenerator<string, OpenRouterUsageMetadata | undefined, unknown>
    > {
        const apiKey = options.apiKey || this.config.apiKey
        return this.openChatStreamWithFallback(options, apiKey)
    }

    async *streamChat(
        options: OpenRouterChatOptions,
    ): AsyncGenerator<string, OpenRouterUsageMetadata | undefined, unknown> {
        const stream = await this.openChatStream(options)
        return yield* stream
    }

    private async *readChatStreamResponse(
        body: ReadableStream<Uint8Array>,
    ): AsyncGenerator<string, OpenRouterUsageMetadata | undefined, unknown> {
        const reader = body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''
        let usage: OpenRouterUsageMetadata | undefined
        let providerGenerationId: string | undefined
        let modelId: string | undefined

        try {
            while (true) {
                const { done, value } = await reader.read()
                if (done) break

                buffer += decoder.decode(value, { stream: true })
                const lines = buffer.split('\n')
                buffer = lines.pop() || ''

                for (const line of lines) {
                    if (line.startsWith('data: ')) {
                        const dataStr = line.slice(6).trim()
                        if (dataStr === '[DONE]') continue

                        try {
                            const data = JSON.parse(
                                dataStr,
                            ) as OpenRouterChatStreamPayload
                            if (data.error || data.message) {
                                const body = JSON.stringify(data)
                                throw new OpenRouterApiError(
                                    getOpenRouterErrorMessage(body),
                                    200,
                                    body,
                                )
                            }

                            const choice = data.choices?.[0]
                            providerGenerationId =
                                data.id ?? providerGenerationId
                            modelId = data.model ?? modelId
                            const content =
                                extractOpenRouterTextContent(
                                    choice?.delta?.content,
                                ) ||
                                extractOpenRouterTextContent(
                                    choice?.message?.content,
                                ) ||
                                extractOpenRouterTextContent(
                                    choice?.delta?.refusal,
                                )
                            if (content.length > 0) {
                                yield content
                            }

                            if (data.usage) {
                                usage = {
                                    ...data.usage,
                                    ...(providerGenerationId
                                        ? {
                                              provider_generation_id:
                                                  providerGenerationId,
                                          }
                                        : {}),
                                    ...(modelId ? { model_id: modelId } : {}),
                                }
                            }
                        } catch (e) {
                            if (e instanceof OpenRouterApiError) {
                                throw e
                            }
                            // ignore invalid lines
                        }
                    }
                }
            }
        } finally {
            reader.releaseLock()
        }

        return usage
    }

    private async *openChatStreamWithFallback(
        options: OpenRouterChatOptions,
        apiKey: string | undefined,
    ): AsyncGenerator<string, OpenRouterUsageMetadata | undefined, unknown> {
        if (!apiKey) {
            throw new Error('OpenRouter API key is required')
        }

        const { messages, headers = {}, provider, signal } = options
        const response = await fetch(this.getChatCompletionsUrl(), {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${apiKey}`,
                'Content-Type': 'application/json',
                'HTTP-Referer': 'https://memex.garden',
                'X-Title': 'Memex',
                ...headers,
            },
            body: JSON.stringify(
                buildChatCompletionBody({
                    model: options.model.primary,
                    messages,
                    provider,
                    stream: true,
                    reasoning: buildReasoningConfig(
                        options,
                        options.model.primary,
                    ),
                    temperature: options.temperature,
                    topP: options.topP,
                    seed: options.seed,
                    maxTokens: options.maxTokens,
                    responseFormat: options.responseFormat,
                }),
            ),
            signal,
        })

        await assertOpenRouterResponseOk(response)

        if (!response.body) {
            throw new Error('No response body')
        }

        return yield* this.readChatStreamResponse(response.body)
    }

    evaluateChatSearchNeed(
        input: {
            question: string
            recentMessages: Array<{ role: string; content: string }>
            existingReferenceCount: number
        },
        billingContext: OpenRouterBillingContext,
        memexServicesCredential?: MemexServicesCredential | null,
    ): Effect.Effect<ChatSearchNeedDecision, unknown> {
        return this.chat({
            model: createOpenRouterChatModelConfig(CHAT_SEARCH_PLANNER_MODEL),
            messages: [
                {
                    role: 'system',
                    content: CHAT_SEARCH_NEED_SYSTEM_PROMPT,
                },
                {
                    role: 'user',
                    content: JSON.stringify(input),
                },
            ],
            billingContext,
            memexServicesCredential,
        }).pipe(
            Effect.map(({ content }) =>
                parseChatSearchNeedResponse(input, content),
            ),
        )
    }

    planChatSearchQueries(
        query: string,
        billingContext: OpenRouterBillingContext,
        memexServicesCredential?: MemexServicesCredential | null,
    ): Effect.Effect<string[], unknown> {
        return this.chat({
            model: createOpenRouterChatModelConfig(CHAT_SEARCH_PLANNER_MODEL),
            messages: [
                {
                    role: 'system',
                    content: CHAT_SEARCH_PLANNER_SYSTEM_PROMPT,
                },
                {
                    role: 'user',
                    content: JSON.stringify({
                        question: query,
                    }),
                },
            ],
            billingContext,
            memexServicesCredential,
        }).pipe(
            Effect.map(({ content }) =>
                parseChatSearchPlannerResponse(query, content),
            ),
        )
    }

    async listModels(options?: {
        apiKey?: string
        signal?: AbortSignal
    }): Promise<OpenRouterModelSummary[]> {
        const catalogEntries = await this.listModelCatalogEntries(options)

        return catalogEntries
            .map(
                ({
                    rawMetadata: _rawMetadata,
                    provider: _provider,
                    popularityRank: _popularityRank,
                    ...model
                }) => model,
            )
            .sort((a, b) => a.name.localeCompare(b.name))
    }

    async listModelCatalogEntries(options?: {
        apiKey?: string
        signal?: AbortSignal
        sort?: 'most-popular' | 'top-weekly'
    }): Promise<OpenRouterModelCatalogEntry[]> {
        const apiKey = options?.apiKey || this.config.apiKey
        if (!apiKey) {
            throw new Error('OpenRouter API key is required')
        }

        const modelsUrl = new URL('https://openrouter.ai/api/v1/models')
        modelsUrl.searchParams.set('input_modalities', 'text')
        modelsUrl.searchParams.set('output_modalities', 'text')
        if (options?.sort) {
            modelsUrl.searchParams.set('sort', options.sort)
        }

        const response = await fetch(modelsUrl.toString(), {
            method: 'GET',
            headers: {
                Authorization: `Bearer ${apiKey}`,
                'Content-Type': 'application/json',
                'HTTP-Referer': 'https://memex.garden',
                'X-Title': 'Memex',
            },
            signal: options?.signal,
        })

        await assertOpenRouterResponseOk(response)

        const payload = (await response.json()) as {
            data?: unknown[]
        }

        return (payload.data ?? [])
            .filter(isOpenRouterModelsApiRecord)
            .map(mapOpenRouterModelCatalogEntry)
    }

    rewriteSearchQuery(
        query: string,
        billingContext: OpenRouterBillingContext,
        memexServicesCredential?: MemexServicesCredential | null,
    ): Effect.Effect<SearchRewriteResult, unknown> {
        const primaryModel = resolveQueryRewriteModel(
            this.config.queryRewriteModel,
        )
        const messages: OpenRouterMessage[] = [
            {
                role: 'system',
                content: SEARCH_REWRITE_SYSTEM_PROMPT,
            },
            {
                role: 'user',
                content: JSON.stringify({
                    query,
                    currentDateUTC: new Date().toISOString().slice(0, 10),
                }),
            },
        ]

        const runPrimary = Effect.gen({ self: this }, function* () {
            const { content } = yield* this.chat({
                model: createOpenRouterChatModelConfig(primaryModel, {
                    fallback: false,
                }),
                // No require_parameters: GPT-6 Luna's endpoints do not
                // advertise every parameter sent here, so requiring them
                // answers 404.
                provider: {
                    allow_fallbacks: true,
                    require_parameters: false,
                    sort: 'latency',
                },
                timeoutMs: SEARCH_REWRITE_TIMEOUT_MS,
                reasoning: false,
                disableFallback: true,
                temperature: 0,
                topP: 1,
                seed: SEARCH_REWRITE_SEED,
                maxTokens: 1200,
                responseFormat: { type: 'json_object' },
                messages,
                billingContext,
                memexServicesCredential,
            })

            return yield* Effect.try({
                try: () => parseSearchRewriteResponse(query, content),
                catch: (error) => error,
            })
        })

        const runFallback = (primaryError: unknown) =>
            Effect.gen({ self: this }, function* () {
                // Set require_parameters to false to allow endpoints that do
                // not advertise reasoning or seed parameters. Keep reasoning
                // disabled where supported. Omit responseFormat because Gemini
                // Flash Lite stalls on minified JSON with its json_object decoder.
                const { content } = yield* this.chat({
                    model: createOpenRouterChatModelConfig(
                        QUERY_REWRITE_FALLBACK_MODEL,
                        { fallback: false },
                    ),
                    provider: {
                        allow_fallbacks: true,
                        require_parameters: false,
                        sort: 'latency',
                    },
                    timeoutMs: SEARCH_REWRITE_FALLBACK_TIMEOUT_MS,
                    reasoning: false,
                    disableFallback: true,
                    temperature: 0,
                    topP: 1,
                    seed: SEARCH_REWRITE_SEED,
                    maxTokens: 1200,
                    messages,
                    billingContext,
                    memexServicesCredential,
                })

                const parsed = yield* Effect.try({
                    try: () => parseSearchRewriteResponse(query, content),
                    catch: (error) => error,
                })
                return {
                    ...parsed,
                    fallback: {
                        primaryModel,
                        fallbackModel: QUERY_REWRITE_FALLBACK_MODEL,
                        primaryError,
                    },
                }
            }).pipe(
                Effect.mapError((fallbackError) => {
                    const primaryMessage =
                        primaryError instanceof Error
                            ? primaryError.message
                            : String(primaryError)
                    const fallbackMessage =
                        fallbackError instanceof Error
                            ? fallbackError.message
                            : String(fallbackError)
                    return new Error(
                        `Primary search rewrite (${primaryModel}) failed (${primaryMessage}); fallback (${QUERY_REWRITE_FALLBACK_MODEL}) failed (${fallbackMessage})`,
                        { cause: fallbackError },
                    )
                }),
            )

        return runPrimary.pipe(
            Effect.catch((primaryError) =>
                shouldAttemptSearchRewriteFallback(primaryError, primaryModel)
                    ? runFallback(primaryError)
                    : Effect.fail(primaryError),
            ),
        )
    }

    translateQuery(
        query: string,
        billingContext: OpenRouterBillingContext,
        memexServicesCredential?: MemexServicesCredential | null,
    ): Effect.Effect<string, unknown> {
        return this.chat({
            model: createOpenRouterChatModelConfig(
                resolveQueryRewriteModel(this.config.queryRewriteModel),
            ),
            messages: [
                {
                    role: 'system',
                    content:
                        'You are a search query optimizer. Extract the core keywords and entities from the query, removing conversational filler (e.g., "I am looking for", "find me", "searching for"). Keep the output concise and faithful to the original intent. Output ONLY the keywords. Do NOT include explanations, bolding, quotes, or any other formatting.',
                },
                {
                    role: 'user',
                    content: `Query: ${query}\n\nKeywords:`,
                },
            ],
            billingContext,
            memexServicesCredential,
        }).pipe(Effect.map(({ content }) => content.trim()))
    }
}
