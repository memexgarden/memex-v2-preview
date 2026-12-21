import type { Effect } from 'effect'
import type {
    MemexServicesCredential,
    MemexServicesCredentialKind,
} from '@app/common/features/memex-services/contracts'
import type {
    OpenRouterModelCatalogEntry,
    OpenRouterModelSummary,
} from '@app/common/features/ai-chat/types'
import type { AIModelSelection } from '@app/common/features/entitlements/types'
import type {
    SearchAnchorGroup,
    SearchIntentConfidence,
    SearchMediaIntentFilters,
    SearchPhraseGroup,
} from '@app/common/features/search/types'
import type { NamedEntityQueryMention } from '@app/common/features/named-entities/types'
import type {
    TypeSafeEvaluateOptions,
    TypeSafeEvaluation,
    TypeSafeQuestions,
} from '~/features/typesafe/services/types'

const SEARCH_REWRITE_SUPPORTED_CONTENT_TYPES = [
    'youtube',
    'twitter',
    'tiktok',
    'reddit',
    'web',
    'image',
] as const

type SearchRewriteContentType =
    (typeof SEARCH_REWRITE_SUPPORTED_CONTENT_TYPES)[number]
type SearchRewriteQueryIntent =
    | 'broad-information-gathering'
    | 'specific-content-question'

export interface SearchRewriteFallbackInfo {
    primaryModel: string
    fallbackModel: string
    primaryError: unknown
}

export interface SearchRewriteResult {
    embeddingQuery: string
    dateFilter?: { from?: string; to?: string }
    wordingUncertain?: boolean
    detectedContentTypes: SearchRewriteContentType[]
    queryIntent?: SearchRewriteQueryIntent
    includeAllMatchingContent?: boolean
    mediaIntent?: SearchMediaIntentFilters
    requiredTerms?: string[]
    requiredPhrases?: string[]
    optionalTerms?: string[]
    excludedTerms?: string[]
    intentConfidence?: SearchIntentConfidence
    anchorGroups?: SearchAnchorGroup[]
    phraseGroups?: SearchPhraseGroup[]
    namedEntityMentions?: NamedEntityQueryMention[]
    fallback?: SearchRewriteFallbackInfo
}

export type ChatSearchNeedDecision = {
    action: 'reuse-existing' | 'search'
    rationale?: string
}

export interface OpenRouterMessage {
    role: string
    content: string | unknown[]
}

export type OpenRouterChatModelConfig = {
    primary: string
    fallback: string
}

export type OpenRouterProviderRouting = {
    order?: string[]
    only?: string[]
    ignore?: string[]
    allow_fallbacks?: boolean
    require_parameters?: boolean
    data_collection?: 'allow' | 'deny'
    sort?: 'price' | 'throughput' | 'latency'
}

export type OpenRouterBillingContext =
    | {
          billingScope: 'user_action'
          userId: string
          modelSelection: AIModelSelection
      }
    | {
          billingScope: 'content_entity_processing'
          processingJobId: string
          userId?: string
      }

export interface OpenRouterBillingDispatch {
    /** Decrypted server-side BYOK credential, never exposed to callers. */
    apiKey?: string
    /** Identifies the encrypted key version used for this request. */
    credentialIv?: string
}

export interface OpenRouterChatBillingGateway {
    beforeDispatch(params: {
        context: OpenRouterBillingContext
    }): Promise<OpenRouterBillingDispatch>
    failDispatch(params: {
        context: OpenRouterBillingContext
        dispatch: OpenRouterBillingDispatch
        error: unknown
    }): Promise<void>
}

export interface OpenRouterMemexServicesCredentials {
    readCredentialKind(): Effect.Effect<
        MemexServicesCredentialKind | null,
        unknown
    >
    readCredential(): Effect.Effect<MemexServicesCredential | null, unknown>
}

export interface OpenRouterChatOptions {
    model: OpenRouterChatModelConfig
    messages: OpenRouterMessage[]
    apiKey?: string
    headers?: Record<string, string>
    provider?: OpenRouterProviderRouting
    signal?: AbortSignal
    timeoutMs?: number
    reasoning?: boolean
    disableFallback?: boolean
    temperature?: number
    topP?: number
    seed?: number
    maxTokens?: number
    reasoningEffort?: 'low' | 'medium' | 'high'
    /** Required for chat requests that go through the billing gateway. */
    billingContext?: OpenRouterBillingContext
    /** Decrypted memex.garden credential supplied by Logic when no OpenRouter key is configured. */
    memexServicesCredential?: MemexServicesCredential | null
    responseFormat?:
        | {
              type: 'json_object'
          }
        | {
              type: 'json_schema'
              json_schema: {
                  name: string
                  strict?: boolean
                  schema: Record<string, unknown>
              }
          }
}

export type OpenRouterDecisionOptions<Q extends TypeSafeQuestions> =
    TypeSafeEvaluateOptions<Q> & {
        model: string
        apiKey?: string
        billingContext: OpenRouterBillingContext
        memexServicesCredential?: MemexServicesCredential | null
    }

export type OpenRouterDecisionResult<Q extends TypeSafeQuestions> = {
    evaluation: TypeSafeEvaluation<Q>
    usage?: OpenRouterUsageMetadata
    providerGenerationId?: string
}

export interface OpenRouterUsageMetadata {
    prompt_tokens: number
    completion_tokens: number
    total_tokens: number
    /** OpenRouter's authoritative provider-reported cost in USD. */
    cost?: number
    /** Legacy alias retained for previously recorded responses. */
    total_cost?: number
    input_cost?: number
    output_cost?: number
    cost_details?: {
        upstream_inference_prompt_cost?: number
        upstream_inference_completions_cost?: number
    }
    /** Internal transport metadata captured from streaming response frames. */
    provider_generation_id?: string
    model_id?: string
}

export type OpenRouterEmbeddingDispatchResult<T> = {
    value: T
    usage?: OpenRouterUsageMetadata
    providerGenerationId?: string
}

export interface OpenRouterProxyChatOptions {
    body: Record<string, unknown>
    apiKey?: string
    signal?: AbortSignal
}

export interface StreamChatResult {
    content: string
    usage?: OpenRouterUsageMetadata
}

export interface OpenRouterServiceInterface {
    hasApiKey(): boolean
    /** Its own key, or the memex.garden account of a self-hosted instance. */
    supportsChat(): Promise<boolean>
    supportsChatEffect?(): Effect.Effect<boolean, unknown>
    supportsEmbeddings(): Promise<boolean>
    supportsEmbeddingsEffect?(): Effect.Effect<boolean, unknown>
    evaluateDecisions?<const Q extends TypeSafeQuestions>(
        options: OpenRouterDecisionOptions<Q>,
    ): Promise<OpenRouterDecisionResult<Q>>
    chat(options: OpenRouterChatOptions): Promise<{
        content: string
        usage?: OpenRouterUsageMetadata
        reasoning?: boolean
        providerGenerationId?: string
        modelId?: string
    }>
    streamChat(
        options: OpenRouterChatOptions,
    ): AsyncGenerator<string, OpenRouterUsageMetadata | undefined, unknown>
    openChatStream?(
        options: OpenRouterChatOptions,
    ): Promise<
        AsyncGenerator<string, OpenRouterUsageMetadata | undefined, unknown>
    >
    proxyChatCompletions?(
        options: OpenRouterProxyChatOptions,
    ): Promise<Response>
    listModels(options?: {
        apiKey?: string
        signal?: AbortSignal
    }): Promise<OpenRouterModelSummary[]>
    listModelCatalogEntries?(options?: {
        apiKey?: string
        signal?: AbortSignal
        sort?: 'most-popular' | 'top-weekly'
    }): Promise<OpenRouterModelCatalogEntry[]>
    generateEmbedding(
        text: string,
        billingContext: OpenRouterBillingContext,
        apiKey?: string,
    ): Promise<number[]>
    generateEmbeddingWithUsage?(
        text: string,
        billingContext: OpenRouterBillingContext,
        apiKey?: string,
    ): Promise<OpenRouterEmbeddingDispatchResult<number[]>>
    generateEmbeddings(
        texts: string[],
        billingContext: OpenRouterBillingContext,
        apiKey?: string,
    ): Promise<number[][]>
    generateEmbeddingsWithUsage?(
        texts: string[],
        billingContext: OpenRouterBillingContext,
        apiKey?: string,
    ): Promise<OpenRouterEmbeddingDispatchResult<number[][]>>
    generateImageEmbedding?(
        imageUrl: string,
        billingContext: OpenRouterBillingContext,
        apiKey?: string,
    ): Promise<number[]>
    generateImageEmbeddingWithUsage?(
        imageUrl: string,
        billingContext: OpenRouterBillingContext,
        apiKey?: string,
    ): Promise<OpenRouterEmbeddingDispatchResult<number[]>>
    evaluateChatSearchNeed(
        input: {
            question: string
            recentMessages: Array<{ role: string; content: string }>
            existingReferenceCount: number
        },
        billingContext: OpenRouterBillingContext,
    ): Promise<ChatSearchNeedDecision>
    planChatSearchQueries(
        query: string,
        billingContext: OpenRouterBillingContext,
    ): Promise<string[]>
    rewriteSearchQuery(
        query: string,
        billingContext: OpenRouterBillingContext,
    ): Promise<SearchRewriteResult>
    translateQuery(
        query: string,
        billingContext: OpenRouterBillingContext,
    ): Promise<string>
}

export type OpenRouterChatServiceInterface = Omit<
    OpenRouterServiceInterface,
    | 'supportsChat'
    | 'supportsChatEffect'
    | 'evaluateDecisions'
    | 'chat'
    | 'supportsEmbeddings'
    | 'supportsEmbeddingsEffect'
    | 'generateEmbedding'
    | 'generateEmbeddingWithUsage'
    | 'generateEmbeddings'
    | 'generateEmbeddingsWithUsage'
    | 'generateImageEmbedding'
    | 'generateImageEmbeddingWithUsage'
    | 'evaluateChatSearchNeed'
    | 'planChatSearchQueries'
    | 'rewriteSearchQuery'
    | 'translateQuery'
> & {
    supportsChat(): Effect.Effect<boolean, unknown>
    evaluateDecisions?<const Q extends TypeSafeQuestions>(
        options: OpenRouterDecisionOptions<Q>,
    ): Effect.Effect<OpenRouterDecisionResult<Q>, unknown>
    chat(options: OpenRouterChatOptions): Effect.Effect<
        {
            content: string
            usage?: OpenRouterUsageMetadata
            reasoning?: boolean
            providerGenerationId?: string
            modelId?: string
        },
        unknown
    >
    evaluateChatSearchNeed(
        input: {
            question: string
            recentMessages: Array<{ role: string; content: string }>
            existingReferenceCount: number
        },
        billingContext: OpenRouterBillingContext,
        memexServicesCredential?: MemexServicesCredential | null,
    ): Effect.Effect<ChatSearchNeedDecision, unknown>
    planChatSearchQueries(
        query: string,
        billingContext: OpenRouterBillingContext,
        memexServicesCredential?: MemexServicesCredential | null,
    ): Effect.Effect<string[], unknown>
    rewriteSearchQuery(
        query: string,
        billingContext: OpenRouterBillingContext,
        memexServicesCredential?: MemexServicesCredential | null,
    ): Effect.Effect<SearchRewriteResult, unknown>
    translateQuery(
        query: string,
        billingContext: OpenRouterBillingContext,
        memexServicesCredential?: MemexServicesCredential | null,
    ): Effect.Effect<string, unknown>
}

export interface OpenRouterEmbeddingServiceInterface {
    hasApiKey(): boolean
    supportsEmbeddings(): Effect.Effect<boolean, unknown>
    generateEmbedding(
        text: string,
        apiKey?: string,
        memexServicesCredential?: MemexServicesCredential | null,
    ): Effect.Effect<OpenRouterEmbeddingDispatchResult<number[]>, unknown>
    generateEmbeddings(
        texts: string[],
        apiKey?: string,
        memexServicesCredential?: MemexServicesCredential | null,
    ): Effect.Effect<OpenRouterEmbeddingDispatchResult<number[][]>, unknown>
    generateImageEmbedding(
        imageUrl: string,
        apiKey?: string,
        memexServicesCredential?: MemexServicesCredential | null,
    ): Effect.Effect<OpenRouterEmbeddingDispatchResult<number[]>, unknown>
}

export const QUERY_REWRITE_MODEL = 'openai/gpt-6-luna'
export const QUERY_REWRITE_FALLBACK_MODEL = 'google/gemini-2.5-flash-lite'
export const resolveQueryRewriteModel = (model?: string): string =>
    model?.trim() || QUERY_REWRITE_MODEL
export const SEARCH_REWRITE_SEED = 1701

/**
 * Bump when the expected rewrite JSON shape changes, including field names,
 * requiredness, allowed values, or response-format constraints.
 */
export const SEARCH_REWRITE_SCHEMA_VERSION = 'search-rewrite-schema-v5'
export const SEARCH_REWRITE_PROMPT_VERSION = 'search-rewrite-prompt-v11'
export const SEARCH_REWRITE_PARSER_VERSION = 'search-rewrite-parser-v6'

export class OpenRouterApiError extends Error {
    constructor(
        message: string,
        public readonly status: number,
        public readonly body: string,
    ) {
        super(message)
        this.name = 'OpenRouterApiError'
    }
}

export class OpenRouterDecisionTransportError extends Error {
    readonly status?: number

    constructor(cause: unknown) {
        super('OpenRouter decision request failed', { cause })
        this.name = 'OpenRouterDecisionTransportError'
        if (cause instanceof OpenRouterApiError) this.status = cause.status
    }
}
