import { Effect } from 'effect'
import { runBoundaryEffect } from '../../core/handlers/handler-effect'
import {
    getEmbeddingFailureReason,
    isMissingOpenRouterConfigError,
} from './embedding-failure'
import {
    ANNOTATION_MEMORY_QUERY_PATTERNS,
    GENERIC_MEMORY_QUERY_PATTERNS,
    IMAGE_MEMORY_QUERY_PATTERNS,
    PODCAST_MEMORY_QUERY_PATTERNS,
    EXPLICIT_YOUTUBE_INTENT_PATTERN,
    EXPLICIT_WEB_INTENT_PATTERN,
} from './memory-query-patterns'
import type {
    MemorySearchSession,
    SearchSessionStore,
} from './search-session-store'
import { createClient } from '@supabase/supabase-js'
import { isReadOnlyDemoSearch } from './resolve-effective-search-user'
import { hasJevKeyEffect } from './has-jev-key'
import {
    prepareSearchFlow as runPrepareSearchFlow,
    type SearchFlowOptions,
} from './prepare-search-flow'
import {
    getSemanticAnchorEligibilityMode,
    getSemanticAnchorEmbeddingLimit,
    resolveSemanticAnchorEligibility,
    resolveSemanticAnchorRetrievalConfidence,
    selectSemanticAnchorEmbeddingInputs,
    SEMANTIC_ANCHOR_ELIGIBILITY_VERSION,
    SEMANTIC_ANCHOR_MAX_WEAK_TOP_WEIGHTED_EVIDENCE,
    SEMANTIC_ANCHOR_RETRIEVAL_CONFIDENCE_VERSION,
    type SemanticAnchorEmbeddingInput,
    type SemanticAnchorRetrievalConfidenceDebug,
} from './semantic-anchor-planning'
export {
    resolveSemanticAnchorEligibility,
    resolveSemanticAnchorRetrievalConfidence,
    SEMANTIC_ANCHOR_ELIGIBILITY_VERSION,
    SEMANTIC_ANCHOR_MAX_WEAK_TOP_WEIGHTED_EVIDENCE,
    SEMANTIC_ANCHOR_RETRIEVAL_CONFIDENCE_VERSION,
}
import {
    isSearchRewriteResult,
    normalizeRewriteDetectedContentTypes,
    normalizeSearchRewriteResult,
    parseCachedSearchRewritePayload,
    serializeCachedSearchRewritePayload,
} from './search-rewrite-normalization'
import { NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID } from '@app/common/features/feature-flags'
import {
    NAMED_ENTITY_QUERY_POLICY_VERSION,
    normalizeNamedEntityQueryMentions,
    type NamedEntityQueryMention,
} from '@app/common/features/named-entities/query'
import { QueryNamedEntityResolutionLogic } from './query-named-entity-resolution-logic'
import {
    FeatureFlagAccessError,
    isFeatureEnabledForUser,
} from '../../feature-flags/logic'
import type { NamedEntityKind } from '@app/common/features/named-entities/types'
import {
    parseNamedEntitySearchEvidence,
    type NamedEntitySearchEvidence,
} from '@app/common/features/named-entities/search-evidence'
import {
    mergeContentEntityReferences,
    type ContentReferences,
    type ContentEntity,
    type ContentType,
    type FacebookContentEntity,
    type TagEntity,
    type TiktokContentEntity,
    type TweetContentEntity,
    type YoutubeContentEntity,
} from '@app/common/features/page-interactions/types'
import {
    mapHybridSearchRowsToContentEntities,
    projectContentEntity,
    type HybridSearchRow,
} from '@app/common/features/page-interactions/storage'
import { addContentEntityUrls } from '~/utils/page-interactions'
import {
    buildSearchMeta,
    buildSearchResultProjection,
    normalizeSearchError,
    SearchRequestPreparationLogic,
    type PreparedSearchRequest,
    type SearchRemainingUsageBalance,
    type SearchResultProjection,
} from '@app/common/features/search/logic'
import type { SearchDateBasis } from '@app/common/features/search/types'
import {
    hasSearchQueryTimeFrame,
    intersectSearchDateFilter,
} from '@app/common/features/search/utils/query-date-filter'
import {
    isPersistedContentEntityType,
    type PersistedContentEntityType,
} from '@app/common/features/page-interactions/content-entity-types'
import type { SearchMediaIntentFilters } from '@app/common/features/search/types'
import type { ViewExpression } from '@app/common/features/views/types'
import {
    applySearchIntentHeuristics,
    buildLexicalCandidateConceptGroups,
    buildSearchQueryText,
    buildStrictSearchQueryText,
    countSearchQueryTerms,
    getLexicalCoverageTerms,
    getSearchPrePaginationCoverageConfig,
    SEARCH_INTENT_HEURISTICS_VERSION,
    isLikelyNaturalLanguageSearchQuery,
    normalizeLexicalCoverageToken,
    normalizeTitleLightText,
    preprocessSearchQuery,
    type SearchAnchorEmbedding,
    type SearchAnchorGroup,
    type SearchIntentConfidence,
    type SearchPrePaginationCoverageConfig,
    type SearchPhraseGroup,
    type SearchQueryTextMatchMode,
} from '@app/common/features/search/utils'
import { resolveHybridSearchRankingConfig } from '@app/common/features/search/ranking-config'
import type {
    ReferencesByResultId,
    SearchChunkMatchContext,
    SearchChunkMatchContextsByResultId,
    SearchContentRawOutput,
    SearchIncludeNotesOption,
    SearchQualityWarning,
    SearchRankingDebug,
    SearchRewriteWarning,
    SearchRetrievalDebug,
    SearchRetrievalDebugResultScore,
    SearchResultEntity,
} from '@app/common/features/cloud-functions/services/types'
import { getNowIso } from '@app/common/storage/database-helpers'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import { normalizeTiktokMediaEntries } from '@app/common/features/tiktok/utils/media'
import { getPublicImageUrl } from '~/utils/image-url'
import {
    type OpenRouterBillingContext,
    type SearchRewriteResult,
    resolveQueryRewriteModel,
    SEARCH_REWRITE_PARSER_VERSION,
    SEARCH_REWRITE_PROMPT_VERSION,
    SEARCH_REWRITE_SCHEMA_VERSION,
    SEARCH_REWRITE_SEED,
} from '../../open-router/types'
import type { BackendDatabase } from '../../../types/database'
import type { Json } from '@app/common/storage/database.types'
import { getEnv } from '../../../utils/env'
import {
    extractTwitterImageMediaEntries,
    extractTwitterVideoMediaEntries,
    normalizeTwitterMediaEntries,
} from '@app/common/features/twitter/utils/media'
import { normalizeWebContentEntities } from '@app/common/features/page-interactions/utils/normalize-web-content-entity'
import { extractContentText } from '../extractors/registry'
import {
    parseSearchRewriteDecisionMode,
    resolveSearchRewriteDecision,
    SEARCH_REWRITE_DECISION_VERSION,
    type ResolvedSearchRewriteDecision,
    type SearchRewriteClassification,
} from './search-rewrite-decision'
import {
    resolveSearchRewriteRetrievalConfidence,
    SEARCH_REWRITE_MIN_STRONG_NORMALIZED_FTS_SCORE,
    SEARCH_REWRITE_MIN_STRONG_NORMALIZED_VECTOR_SCORE,
    SEARCH_REWRITE_MIN_STRONG_TERM_COVERAGE,
    SEARCH_REWRITE_MIN_CROSS_CHANNEL_FTS_SCORE,
    SEARCH_REWRITE_MIN_CROSS_CHANNEL_VECTOR_SCORE,
    SEARCH_REWRITE_RETRIEVAL_CONFIDENCE_VERSION,
} from './search-rewrite-retrieval-confidence'
import { applySearchRankingExperimentConfig as applySearchRankingExperimentConfigOverride } from './search-ranking-experiments'
import {
    isAiBillingError,
    MAX_RERANK_WINDOW,
    type SearchRerankDeps,
    type SearchRerankModelSelection,
    type SearchRerankProfile,
} from './search-rerank-logic'

import type { JevSearchRerankModelSelection } from './jev-search-rerank-logic'
import {
    DEFAULT_TYPESAFE_MODEL,
    OPENROUTER_JEV_MODEL,
} from '../../typesafe/types'
import { moveIncludedContentTypesToFilter } from './scope-content-types'
import {
    normalizeHashInput,
    normalizeSearchRewriteCacheQuery,
    persistSearchQueryEmbedding,
    readReusableQueryEmbedding,
    sha256Hex,
} from './search-query-embedding-cache'
import {
    createSearchExecutionTimingsRecorder,
    createSearchPreparationTimingsRecorder,
    type SearchExecutionTimingsCallback,
    type SearchPreparationTimingsCallback,
    type SearchServerPhaseTimings,
} from './search-server-timing'
import {
    resolveEligibleContentIdsFromResultTypes,
    resolvePureContentTypeNarrowingTypes,
    resolveSearchSessionView,
} from './search-session-scope'
import {
    canRankWithPageMembershipCheck,
    canUseDirectQdrantUserScope,
    compileQdrantSearchScope,
    type QdrantContentScope,
} from './qdrant-scope'
import { EMBED_DIMENSIONS, EMBED_MODEL } from '../constants'
import {
    SEARCH_JEV_CLASSIFICATION_VERSION,
    type JevSearchClassification,
} from './jev-search-query-classification-logic'
import {
    buildQdrantSearchScopeKey,
    type PreResolvedQdrantSearchScope,
    type SearchRetrievalTiming,
} from './search-retrieval-logic'
import {
    resolveSearchRetrievalBackend,
    searchRetrievalIdentity,
    type SearchRetrievalConfiguration,
} from './retrieval-backend'
import type {
    SearchRerankCandidateSummary,
    SearchRerankEvidenceSummary,
} from './types'
import type { SearchRetrievalExecutor } from '@app/common/features/page-interactions/types'

export {
    MAX_RERANK_WINDOW,
    type SearchRerankProfile,
} from './search-rerank-logic'

type SearchPageRerankModelSelection =
    | SearchRerankModelSelection
    | JevSearchRerankModelSelection

function isLegacyRerankModelSelection(
    selection: SearchPageRerankModelSelection,
): selection is SearchRerankModelSelection {
    return (
        selection.source === 'provider' ||
        (selection.source === 'openrouter' &&
            (selection.model === 'qwen/qwen3.7-flash' ||
                selection.model === 'qwen/qwen3.5-flash-02-23'))
    )
}

type SearchPageRerankDeps = SearchRerankDeps

const AMBIGUOUS_REWRITE_CONTENT_TYPES: ContentType[] = [
    'youtube',
    'twitter',
    'tiktok',
    'reddit',
    'web',
    'image',
]
const EMPTY_SEARCH_REMAINING_USAGE_BALANCE: SearchRemainingUsageBalance = {
    usageBalancePaygMicros: 0,
    usageBalanceSubscriptionMicros: 0,
    total: 0,
}
const RERANK_CANDIDATE_TEXT_CHAR_LIMIT = 500
const RERANK_CHUNK_TEXT_CHAR_LIMIT = 500
const RERANK_EVIDENCE_LIMIT = 2
const LEXICAL_COVERAGE_RRF_K = 60
const LEXICAL_COVERAGE_WEIGHT = 1
const LEXICAL_COVERAGE_MIN_QUERY_TERMS = 5
const LEXICAL_COVERAGE_DIAGNOSTIC_RANK_LIMIT = 30
const LEXICAL_COVERAGE_PRESERVE_MAX_SEARCHABLE_UNITS = 32
const SEARCH_SESSION_PAYLOAD_V2 = 'search-session-payload-v2'
const SEARCH_SESSION_REQUEST_VERSION = 'search-session-request-v6'
// The most chunks per retrieval channel the list is ranked from, and with
// that the most results it can hold. A query with more matches has an
// incomplete list, and requests past its end run fresh searches.
const SEARCH_SESSION_CANDIDATE_LIMIT = 1000
const FIRST_PAGE_CANDIDATE_LIMIT = 512
const SESSION_BUILD_WAIT_MS = 12_000
// Result cards show at most this many matched snippets.
export const MAX_STREAM_RESULT_CHUNK_MATCHES = 3
const SEARCH_SESSION_CHUNK_MATCHES_PER_RESULT = MAX_STREAM_RESULT_CHUNK_MATCHES
export const STREAM_RESULT_ENTITY_OMITTED_FIELDS = [
    'article_body',
    'comments',
    'computed',
    'full_text',
    'html',
    'image_analysis',
    'messages',
] as const
// Keep cached pre-warmed page payloads bounded to one page of compact cards.
const MAX_PREWARMED_HYDRATED_PAGE_RESULTS = 30
const SEARCH_REWRITE_CACHE_TTL_MS = 24 * 60 * 60 * 1000

const applySearchRankingExperimentConfig = (
    config: ReturnType<typeof resolveHybridSearchRankingConfig>,
): ReturnType<typeof resolveHybridSearchRankingConfig> =>
    applySearchRankingExperimentConfigOverride({
        config,
        environment: {
            ftsParentAggregation: getEnv('SEARCH_FTS_PARENT_AGGREGATION'),
            ftsRemainderDiscount: getEnv('SEARCH_FTS_REMAINDER_DISCOUNT'),
            ftsLengthNormalization: getEnv('SEARCH_FTS_LENGTH_NORMALIZATION'),
            ftsLengthNormalizationStrength: getEnv(
                'SEARCH_FTS_LENGTH_NORMALIZATION_STRENGTH',
            ),
            ftsLengthNormalizationMinFactor: getEnv(
                'SEARCH_FTS_LENGTH_NORMALIZATION_MIN_FACTOR',
            ),
        },
    })
const isSearchRewriteCacheEnabled = (): boolean =>
    !['disabled', 'false', '0'].includes(
        getEnv('SEARCH_REWRITE_CACHE_ENABLED').trim().toLowerCase(),
    )
const getSearchRewriteDecisionMode = () =>
    parseSearchRewriteDecisionMode(getEnv('SEARCH_REWRITE_DECISION_MODE'))
const shouldIncludeSearchTimingDebug = (): boolean =>
    getEnv('NODE_ENV') !== 'production' && getEnv('APP_ENV') !== 'production'
const getSearchRewritePipelineVersions = () => ({
    model: resolveQueryRewriteModel(getEnv('SEARCH_QUERY_REWRITE_MODEL')),
    seed: SEARCH_REWRITE_SEED,
    prompt: SEARCH_REWRITE_PROMPT_VERSION,
    schema: SEARCH_REWRITE_SCHEMA_VERSION,
    parser: SEARCH_REWRITE_PARSER_VERSION,
    heuristics: SEARCH_INTENT_HEURISTICS_VERSION,
    jevClassification: SEARCH_JEV_CLASSIFICATION_VERSION,
    jevOpenRouterModel: OPENROUTER_JEV_MODEL,
    jevTypeSafeModel: getEnv('TYPESAFE_MODEL').trim() || DEFAULT_TYPESAFE_MODEL,
})
const isStatementTimeoutError = (error: unknown): boolean =>
    !!error &&
    typeof error === 'object' &&
    ((error as { code?: unknown }).code === '57014' ||
        (typeof (error as { message?: unknown }).message === 'string' &&
            (error as { message: string }).message.includes(
                'statement timeout',
            )))

const getRequestApiKey = (request: Request): string | null => {
    const apiKey =
        request.headers.get('x-memex-key') ??
        request.headers.get('apiKey') ??
        request.headers.get('x-api-key')

    return apiKey?.trim() || null
}

const getRequestAuthorizationHeader = (request: Request): string | null =>
    request.headers.get('authorization')?.trim() || null

const getSearchRouting = (deps: FunctionHandlerDeps) =>
    deps.searchRuntimeWorkflow.resolveApiRouting((name) =>
        name === 'MEMEX_API_URL' ? deps.getApiUrl() : getEnv(name),
    )

/** Search RPCs run only with the service-role key, never as the user. */
const getDirectRpcAuthContext = (
    deps: FunctionHandlerDeps,
): {
    apiKey: string
    authorizationHeader: string
} => {
    const serviceRoleKey = getEnv('MEMEX_SERVICE_ROLE_KEY').trim()
    if (serviceRoleKey.length === 0) {
        const error = new Error(
            'MEMEX_SERVICE_ROLE_KEY environment variable is not set; search requires it',
        )
        deps.services.backendSentry.captureException(error, {
            context: 'search:missing-service-role-key',
        })
        throw error
    }

    return {
        apiKey: serviceRoleKey,
        authorizationHeader: `Bearer ${serviceRoleKey}`,
    }
}

const toPgVector = (embedding: number[]): string => `[${embedding.join(',')}]`

const getSearchRetrievalConfiguration = (): SearchRetrievalConfiguration => ({
    collection: getEnv('QDRANT_COLLECTION'),
})

const executeSearchRetrievalRpc = async (
    deps: FunctionHandlerDeps,
    params: Parameters<SearchRetrievalExecutor>[0] & {
        apiUrl: string
        apiKey: string
        authorizationHeader: string
    },
    onRetrievalTiming?: (timing: SearchRetrievalTiming) => void,
    preResolvedScope?: PreResolvedQdrantSearchScope,
): Promise<unknown> => {
    const startedAt = Date.now()
    const configuration = getSearchRetrievalConfiguration()
    const logTiming =
        getEnv('NODE_ENV') !== 'test' || getEnv('SEARCH_TIMING_LOGS') === 'true'
    let selectedBackend: 'postgres' | 'qdrant' | 'unresolved' = 'unresolved'
    try {
        if (typeof params.payload.p_user_id === 'string') {
            selectedBackend = resolveSearchRetrievalBackend(
                params.payload.p_user_id,
                configuration,
            )
        }
        return await deps.searchWorkflow.retrieve({
            params,
            context: params,
            configuration,
            preResolvedScope,
            signal: deps.request?.signal,
            onTiming: (timing) => {
                onRetrievalTiming?.(timing)
                if (!logTiming) return
                deps.services.logger.warn('search.retrieval', {
                    error: false,
                    ...timing,
                })
            },
        })
    } catch (error) {
        if (logTiming) {
            deps.services.logger.warn('search.retrieval', {
                error: true,
                selectedBackend,
                totalMs: Date.now() - startedAt,
            })
        }
        throw error
    }
}

type CompiledSearchPlan = NonNullable<
    PreparedSearchRequest['searchParams']['compiledSearchPlan']
>
type PlannedSemanticEmbeddingResult = {
    requested: boolean
    generated: boolean
    embedding?: number[]
    durationMs?: number
    failureReason?: SearchRetrievalDebug['semanticEmbedding']['failureReason']
}
type SpeculativeQueryEmbeddingOutcome =
    | { ok: true; result: PlannedSemanticEmbeddingResult }
    | {
          ok: false
          stage: 'cache_read' | 'generate'
          error: unknown
          durationMs: number
      }
type SpeculativeQueryEmbeddingHandle = {
    normalizedQueryText: string
    promise: Promise<SpeculativeQueryEmbeddingOutcome>
}
type SpeculativeSearchPrefetch = {
    queryEmbedding?: SpeculativeQueryEmbeddingHandle
    scope?: PreResolvedQdrantSearchScope
}
type SpeculativeSearchPrefetchSlot = {
    prefetch?: SpeculativeSearchPrefetch
}
const speculativePrefetchByPrepared = new WeakMap<
    PreparedSearchRequest,
    SpeculativeSearchPrefetch
>()
const speculativePrefetchByPlan = new WeakMap<
    CompiledSearchPlan,
    SpeculativeSearchPrefetch
>()
const suppressUnhandledRejection = <T>(promise: Promise<T>): Promise<T> => {
    promise.catch(() => undefined)
    return promise
}

export type DeferredSearchChunkContexts = {
    chunkContextsByResultId: SearchContentRawOutput['chunkContextsByResultId']
    chunkMatchContextsByResultId: SearchChunkMatchContextsByResultId
}

type TrackedPromise<T> = {
    promise: Promise<T>
    getSettled: () => { settled: true; value: T } | { settled: false }
}

const trackPromiseSettlement = <T>(promise: Promise<T>): TrackedPromise<T> => {
    let state: { settled: true; value: T } | { settled: false } = {
        settled: false,
    }
    const tracked = promise.then((value) => {
        state = { settled: true, value }
        return value
    })
    suppressUnhandledRejection(tracked)
    return {
        promise: tracked,
        getSettled: () => state,
    }
}
const normalizeSpeculativeEmbeddingQueryText = (text: string): string =>
    text.trim().replace(/\s+/g, ' ')
type SemanticAnchorEmbeddingDebug = NonNullable<
    SearchRetrievalDebug['semanticAnchorEmbeddings']
>
type PlannedSemanticAnchorEmbeddingResult = {
    anchorEmbeddings?: SearchAnchorEmbedding[]
    debug?: SemanticAnchorEmbeddingDebug
}
type PlannedSearchEmbeddingsResult = {
    query: PlannedSemanticEmbeddingResult
    anchors: PlannedSemanticAnchorEmbeddingResult
    anchorEligibility: NonNullable<
        SearchRetrievalDebug['semanticAnchorEligibility']
    >
    qualityDegraded: boolean
    strategy: NonNullable<
        NonNullable<SearchRetrievalDebug['timings']>['embeddingStrategy']
    >
    deferredAnchorInputs?: SemanticAnchorEmbeddingInput[]
}

type SearchRewriteMetadata = NonNullable<
    PreparedSearchRequest['searchParams']['searchRewrite']
>

type CachedSearchRewriteEntry = {
    rewriteResult: SearchRewriteResult
    jevClassification?: JevSearchClassification
    expiresAt: string
}

type SearchRewritePlanningResult = {
    rewriteResult: SearchRewriteResult
    plannerApplied: boolean
    jevClassification?: JevSearchClassification
    metadata: SearchRewriteMetadata
}

type SearchRewriteCacheDiagnostic = NonNullable<
    NonNullable<SearchRewriteMetadata['debug']>['cache']
>

type SearchRewriteCacheContext = {
    key: string
    userId: string
    searchMode: 'lexical' | 'hybrid'
    read: () => Promise<CachedSearchRewriteEntry | null>
    write: (entry: {
        rewriteResult: SearchRewriteResult
        jevClassification?: JevSearchClassification
    }) => Promise<string>
}

type SearchExecutionResult = {
    results: ContentEntity[]
    extraEntities: ContentEntity[]
    referencedEntities: ContentEntity[]
    referencedTags: TagEntity[]
    referencesByContentEntityId: NonNullable<
        ContentReferences['referencesByContentEntityId']
    >
    chunkMatches: Array<{
        resultId: string
        contentEntityId: string
        sourceContentEntityId: string
        evidenceScore?: number
        contributionScore?: number
        namedEntityEvidence?: NamedEntitySearchEvidence[]
    }>
    /** Ranking-only output: each result's matched chunks in match order. */
    rankingMatchedChunksByResultId?: Record<string, RankingMatchedChunk[]>
    lexicalCoverageEvidenceByResultId?: Record<string, string[]>
    exactChunkMatchesByResultId?: Record<string, SearchChunkMatchContext[]>
    resultScores?: SearchRetrievalDebugResultScore[]
    /**
     * The ranking did not check library membership: each visible page must
     * keep only candidates that are still saved (`selectSavedLibraryPage`).
     */
    pageMembershipCheckApplied?: boolean
}

type RankingMatchedChunk = { searchChunkId: string; isTitle: boolean }
type SearchChunkMatch = SearchExecutionResult['chunkMatches'][number]

export type HydratedPageEntry = {
    resultIds: string[]
    /**
     * A membership-checked page: the candidates it consumed, through its
     * last result, and whether a saved candidate follows them.
     */
    savedLibraryPage?: {
        consumedCandidateCount: number
        hasMoreCandidates: boolean
    }
    includeNotes?: SearchIncludeNotesOption
    projection: SearchResultProjection
    includeChunkContext: boolean
    results: SearchResultEntity[]
    extraEntities: ContentEntity[]
    referencesByResultId: ReferencesByResultId
    referencedEntities: ContentEntity[]
    referencedTags: TagEntity[]
    chunkMatchContextsByResultId: SearchChunkMatchContextsByResultId
}

export type SearchSessionSnapshotPayloadV2 = {
    rankingDependsOnTags?: boolean
    version: typeof SEARCH_SESSION_PAYLOAD_V2
    rerankedBlock?: {
        start: number
        candidateIds: string[]
        rerankApplied: boolean
    }
    earlierCandidateIds?: string[]
    followingBlocks?: Record<string, SearchSessionSnapshotPayloadV2>
    nextBlockStart?: number
    retrievalBackend?: string
    baseResultIds: string[]
    resultContentIdsByResultId: Record<string, string>
    resultTypesByResultId: Record<string, PersistedContentEntityType>
    resultScores: SearchRetrievalDebugResultScore[]
    chunkMatches: SearchChunkMatch[]
    hydration: {
        retrievalMode: SearchRetrievalDebug['retrievalMode']
        projection: SearchResultProjection
        searchParams: PreparedSearchRequest['searchParams']
        includeNotes?: SearchIncludeNotesOption
    }
    /** The user's library state when the list was ranked. */
    libraryChangeMarker?: string
    /** The text and model of `hydration.searchParams.queryEmbedding`. */
    queryEmbeddingText?: string
    queryEmbeddingModel?: string
    /** Whether the list holds every match, so no search can add to it. */
    listComplete?: boolean
    /**
     * The list was ranked from Qdrant's user scope without checking the
     * library. Each page keeps only candidates that are still saved.
     */
    pageMembershipCheck?: boolean
    /**
     * The search that built the list, and the page it showed before the
     * list existed. Later pages of that search continue after this page.
     */
    originRequestHash?: string
    originFirstPageResultIds?: string[]
    searchRewriteStatus?: SearchRewriteMetadata['status']
    searchRewriteWarning?: SearchRewriteMetadata['warning']
    searchQualityWarning?: SearchQualityWarning
    rerankModelSelection?: SearchPageRerankModelSelection
    retrievalDebug?: SearchRetrievalDebug
}

type SearchSessionRankedList = {
    entry: MemorySearchSession
    payload: SearchSessionSnapshotPayloadV2
}
const toJson = (value: unknown): Json => value as Json

const buildSearchRewriteCacheContext = async (params: {
    deps: FunctionHandlerDeps
    userId: string
    queryText: string
    searchMode: 'lexical' | 'hybrid'
    contentTypes?: ContentType[]
}): Promise<SearchRewriteCacheContext | undefined> => {
    const normalizedQuery = normalizeSearchRewriteCacheQuery(params.queryText)
    const plannerContext = {
        searchMode: params.searchMode,
        contentTypes: [...(params.contentTypes ?? [])].sort(),
        ...(hasSearchQueryTimeFrame(params.queryText)
            ? { currentDateUTC: new Date().toISOString().slice(0, 10) }
            : {}),
    }
    const pipelineFingerprint = await sha256Hex(
        getSearchRewritePipelineVersions(),
    )
    const key = await sha256Hex({
        normalizedQuery,
        plannerContext,
        pipelineFingerprint,
    })

    return {
        key,
        userId: params.userId,
        searchMode: params.searchMode,
        read: () =>
            params.deps.searchWorkflow.cache.getOrLoadRewrite(
                { userId: params.userId, cacheKey: key },
                async () => {
                    const data =
                        await params.deps.storage.search.getValidRewriteCacheEntry(
                            {
                                userId: params.userId,
                                cacheKey: key,
                                nowIso: getNowIso(),
                            },
                        )
                    if (!data) {
                        return null
                    }
                    const parsed = parseCachedSearchRewritePayload(
                        data.rewrite_result,
                    )
                    if (!parsed) {
                        return null
                    }

                    return {
                        rewriteResult: parsed.rewriteResult,
                        ...(parsed.jevClassification
                            ? { jevClassification: parsed.jevClassification }
                            : {}),
                        expiresAt: data.expires_at,
                    }
                },
            ),
        write: async ({ rewriteResult, jevClassification }) => {
            const now = getNowIso()
            const nextUtcDay = new Date(now)
            nextUtcDay.setUTCHours(24, 0, 0, 0)
            const expiresAt = new Date(
                Math.min(
                    Date.parse(now) + SEARCH_REWRITE_CACHE_TTL_MS,
                    rewriteResult.dateFilter ? nextUtcDay.getTime() : Infinity,
                ),
            ).toISOString()
            await params.deps.storage.search.upsertRewriteCacheEntry({
                userId: params.userId,
                cacheKey: key,
                normalizedQuery,
                searchMode: params.searchMode,
                plannerContext: toJson(plannerContext),
                pipelineFingerprint,
                rewriteResult: serializeCachedSearchRewritePayload({
                    rewriteResult,
                    jevClassification,
                }),
                expiresAt,
                nowIso: now,
            })

            params.deps.searchWorkflow.cache.setRewrite(
                { userId: params.userId, cacheKey: key },
                { rewriteResult, jevClassification, expiresAt },
            )
            return expiresAt
        },
    }
}

export const buildSearchSessionRequestHash = async (params: {
    userId: string
    input: SearchFlowInput
    searchMode: 'lexical' | 'hybrid'
    namedEntityIndexingEnabled?: boolean
    rankedBlock?: Record<string, unknown>
}): Promise<string> =>
    sha256Hex({
        userId: params.userId,
        rankedBlock: params.rankedBlock,
        enableExperimentalCoverageRanking:
            params.input.enableExperimentalCoverageRanking,
        query: params.input.query?.trim() ?? '',
        parseQueryOperators:
            params.input.parseQueryOperators === false ? false : undefined,
        rewriteQuery: params.input.rewriteQuery,
        forceFullQueryProcessing: params.input.forceFullQueryProcessing,
        debugSearchRetrieval: params.input.debugSearchRetrieval || undefined,
        searchMode: params.searchMode,
        retrievalBackend: searchRetrievalIdentity(
            params.userId,
            getSearchRetrievalConfiguration(),
        ),
        rewritePipelineVersions: getSearchRewritePipelineVersions(),
        namedEntityQueryPolicyVersion: NAMED_ENTITY_QUERY_POLICY_VERSION,
        namedEntityIndexingEnabled: params.namedEntityIndexingEnabled,
        rewriteDecisionMode: getSearchRewriteDecisionMode(),
        rewriteDecisionVersion: SEARCH_REWRITE_DECISION_VERSION,
        semanticAnchorEligibilityMode: getSemanticAnchorEligibilityMode(),
        semanticAnchorEligibilityVersion: SEMANTIC_ANCHOR_ELIGIBILITY_VERSION,
        semanticAnchorRetrievalConfidenceVersion:
            SEMANTIC_ANCHOR_RETRIEVAL_CONFIDENCE_VERSION,
        semanticAnchorMaximumWeakTopWeightedEvidence:
            SEMANTIC_ANCHOR_MAX_WEAK_TOP_WEIGHTED_EVIDENCE,
        twitterBotDashboardTid: params.input.twitterBotDashboardTid,
        demoSlug: params.input.demoSlug,
        publicToken: params.input.publicToken,
        viewIds: params.input.viewIds,
        tagName: params.input.tagName,
        tagId: params.input.tagId,
        tag: params.input.tag,
        tag_ids: params.input.tag_ids,
        tagMatchStrategy: params.input.tagMatchStrategy,
        dateFrom: params.input.dateFrom,
        dateTo: params.input.dateTo,
        timeRange: params.input.timeRange,
        contentTypes: params.input.contentTypes,
        siteDomains: params.input.siteDomains,
        contentEntityIds: params.input.contentEntityIds,
        namedEntityIds: params.input.namedEntityIds,
        scopeExpression: params.input.scopeExpression,
        includeUserLibrary: params.input.includeUserLibrary,
        dateBasis: params.input.dateBasis,
        sortBy: params.input.sortBy,
        includeNotes: params.input.includeNotes,
        includeChunkContext: params.input.includeChunkContext,
        relevanceThreshold: params.input.relevanceThreshold,
        enableRerank: params.input.enableRerank,
        forceRerank: params.input.forceRerank,
        rerankProfile: params.input.rerankProfile,
        rerankWindow: params.input.rerankWindow,
        version: SEARCH_SESSION_REQUEST_VERSION,
    })

async function awaitSessionBuild(
    entry: MemorySearchSession,
    signal: AbortSignal,
) {
    if (entry.state.status === 'ready') return entry.state.payload
    signal.throwIfAborted()
    let timeout: ReturnType<typeof setTimeout> | undefined
    let onAbort: (() => void) | undefined
    const interrupted = new Promise<never>((_, reject) => {
        onAbort = () => reject(signal.reason)
        signal.addEventListener('abort', onAbort, { once: true })
        timeout = setTimeout(
            () =>
                reject(
                    new Error(
                        'Search results are still being prepared. Try loading this page again.',
                    ),
                ),
            SESSION_BUILD_WAIT_MS,
        )
    })
    try {
        return await Promise.race([entry.state.promise, interrupted])
    } finally {
        clearTimeout(timeout)
        if (onAbort) signal.removeEventListener('abort', onAbort)
    }
}

const serializeSearchAnchorGroups = (
    anchorGroups?: SearchAnchorGroup[],
):
    | Array<{
          key: string
          exact_terms: string[]
          weight: number
      }>
    | undefined =>
    anchorGroups && anchorGroups.length > 0
        ? anchorGroups.map((anchorGroup) => ({
              key: anchorGroup.key,
              exact_terms: anchorGroup.exactTerms,
              weight: anchorGroup.weight,
          }))
        : undefined

const serializeSearchPhraseGroups = (
    phraseGroups?: SearchPhraseGroup[],
):
    | Array<{
          phrase: string
          weight: number
      }>
    | undefined =>
    phraseGroups && phraseGroups.length > 0
        ? phraseGroups.map((phraseGroup) => ({
              phrase: phraseGroup.phrase,
              weight: phraseGroup.weight,
          }))
        : undefined

const serializeSearchAnchorEmbeddings = (
    anchorEmbeddings?: SearchAnchorEmbedding[],
):
    | Array<{
          key: string
          kind: 'anchor' | 'phrase'
          text: string
          weight: number
          embedding: string
      }>
    | undefined =>
    anchorEmbeddings && anchorEmbeddings.length > 0
        ? anchorEmbeddings.map((anchorEmbedding) => ({
              key: anchorEmbedding.key,
              kind: anchorEmbedding.kind,
              text: anchorEmbedding.text,
              weight: anchorEmbedding.weight,
              embedding: toPgVector(anchorEmbedding.embedding),
          }))
        : undefined

const withStrictIntentRankingConfig = (params: {
    rankingConfig: ReturnType<typeof resolveHybridSearchRankingConfig>
    strictIntentApplied?: boolean
    anchorGroups?: SearchAnchorGroup[]
    phraseGroups?: SearchPhraseGroup[]
    anchorEmbeddings?: SearchAnchorEmbedding[]
}) => {
    if (params.strictIntentApplied !== true) {
        return params.rankingConfig
    }

    const serializedAnchorGroups = serializeSearchAnchorGroups(
        params.anchorGroups,
    )
    const serializedPhraseGroups = serializeSearchPhraseGroups(
        params.phraseGroups,
    )
    const serializedAnchorEmbeddings = serializeSearchAnchorEmbeddings(
        params.anchorEmbeddings,
    )

    if (
        serializedAnchorGroups == null &&
        serializedPhraseGroups == null &&
        serializedAnchorEmbeddings == null
    ) {
        return params.rankingConfig
    }

    const existingStrictIntent = (() => {
        const candidate = (params.rankingConfig as { strictIntent?: unknown })
            .strictIntent
        return candidate != null && typeof candidate === 'object'
            ? (candidate as Record<string, unknown>)
            : {}
    })()

    return {
        ...params.rankingConfig,
        strictIntent: {
            ...existingStrictIntent,
            ...(serializedAnchorGroups != null
                ? { anchorGroups: serializedAnchorGroups }
                : {}),
            ...(serializedPhraseGroups != null
                ? { phraseGroups: serializedPhraseGroups }
                : {}),
            ...(serializedAnchorEmbeddings != null
                ? { anchorEmbeddings: serializedAnchorEmbeddings }
                : {}),
        },
    }
}

const normalizePlanTerms = (terms?: string[]): string[] =>
    Array.from(
        new Set(
            (terms ?? [])
                .map((term) => preprocessSearchQuery(term).trim())
                .filter((term) => term.length > 0),
        ),
    )

const formatWebsearchOperand = (value: string): string =>
    /\s/.test(value) ? `"${value}"` : value

const buildCompiledSearchPlan = (params: {
    originalQueryText: string
    rewriteResult: SearchRewriteResult
    plannerApplied: boolean
}): CompiledSearchPlan => {
    const strictSearchQuery = buildStrictSearchQueryText(params.rewriteResult)
    const semanticQueryText =
        params.rewriteResult.embeddingQuery.trim() ||
        preprocessSearchQuery(params.originalQueryText).trim()

    if (
        strictSearchQuery.strictIntentApplied &&
        typeof strictSearchQuery.queryText === 'string' &&
        strictSearchQuery.queryText.length > 0
    ) {
        return {
            lexicalQueryText: strictSearchQuery.queryText,
            lexicalQueryTextMatchMode: strictSearchQuery.queryTextMatchMode,
            semanticQueryText:
                semanticQueryText.length > 0
                    ? semanticQueryText
                    : strictSearchQuery.queryText,
            plannerApplied: params.plannerApplied,
        }
    }

    const requiredTerms = normalizePlanTerms(params.rewriteResult.requiredTerms)
    const optionalTerms = normalizePlanTerms(params.rewriteResult.optionalTerms)
    const requiredPhrases = normalizePlanTerms(
        params.rewriteResult.requiredPhrases,
    )
    const excludedTerms = normalizePlanTerms(params.rewriteResult.excludedTerms)
    const broadPositiveTerms = [
        ...requiredPhrases.map((phrase) => `"${phrase}"`),
        ...requiredTerms,
        ...optionalTerms,
    ]

    if (excludedTerms.length > 0 && broadPositiveTerms.length > 0) {
        return {
            lexicalQueryText: [
                broadPositiveTerms
                    .map((term) =>
                        term.startsWith('"')
                            ? term
                            : formatWebsearchOperand(term),
                    )
                    .join(' OR '),
                ...excludedTerms.map(
                    (excludedTerm) =>
                        `-${formatWebsearchOperand(excludedTerm)}`,
                ),
            ]
                .filter(Boolean)
                .join(' '),
            lexicalQueryTextMatchMode: 'WEBSEARCH',
            semanticQueryText: semanticQueryText || undefined,
            plannerApplied: params.plannerApplied,
        }
    }

    if (broadPositiveTerms.length > 0) {
        return {
            lexicalQueryText: broadPositiveTerms.join(' '),
            lexicalQueryTextMatchMode: 'OR',
            semanticQueryText: semanticQueryText || undefined,
            plannerApplied: params.plannerApplied,
        }
    }

    return {
        lexicalQueryText: semanticQueryText,
        lexicalQueryTextMatchMode: 'OR',
        semanticQueryText: semanticQueryText || undefined,
        plannerApplied: params.plannerApplied,
    }
}

async function generatePlannedSemanticQueryEmbedding(params: {
    compiledSearchPlan: CompiledSearchPlan
    deps: FunctionHandlerDeps
}): Promise<PlannedSemanticEmbeddingResult> {
    const startedAt = Date.now()
    const semanticQueryText =
        params.compiledSearchPlan.semanticQueryText?.trim()
    if (!semanticQueryText) {
        return {
            requested: false,
            generated: false,
            durationMs: Date.now() - startedAt,
            failureReason: 'missing_semantic_query',
        }
    }

    const reusedEmbedding = await readReusableQueryEmbedding({
        semanticQueryText,
        deps: params.deps,
    })
    if (reusedEmbedding) {
        return {
            requested: true,
            generated: true,
            durationMs: Date.now() - startedAt,
            embedding: reusedEmbedding,
        }
    }

    try {
        const embedding =
            await params.deps.services.openRouter.generateEmbedding(
                semanticQueryText,
                params.deps.aiBillingWorkflow.getRequestUserActionBillingContext(
                    {
                        request: params.deps.request,
                        userId: params.deps.userId!,
                    },
                ),
            )
        persistSearchQueryEmbedding({
            semanticQueryText,
            embedding,
            deps: params.deps,
        })
        return {
            requested: true,
            generated: true,
            durationMs: Date.now() - startedAt,
            embedding,
        }
    } catch (error) {
        if (isAiBillingError(error)) {
            throw error
        }
        const failureReason = getEmbeddingFailureReason(error)
        if (failureReason === 'generation_failed') {
            params.deps.services.logger.warn(
                'Failed to generate semantic query embedding; falling back to lexical retrieval',
                { error },
            )
            params.deps.services.backendSentry.captureException(error, {
                context: 'search:semantic-query-embedding-lexical-fallback',
            })
        }
        return {
            requested: true,
            generated: false,
            durationMs: Date.now() - startedAt,
            failureReason,
        }
    }
}

function startSpeculativeQueryEmbedding(params: {
    semanticQueryText: string
    deps: FunctionHandlerDeps
}): SpeculativeQueryEmbeddingHandle {
    const normalizedQueryText = normalizeSpeculativeEmbeddingQueryText(
        params.semanticQueryText,
    )
    const startedAt = Date.now()
    const promise: Promise<SpeculativeQueryEmbeddingOutcome> = (async () => {
        let reusedEmbedding: number[] | undefined
        try {
            reusedEmbedding = await readReusableQueryEmbedding({
                semanticQueryText: normalizedQueryText,
                deps: params.deps,
            })
        } catch (error) {
            return {
                ok: false,
                stage: 'cache_read' as const,
                error,
                durationMs: Date.now() - startedAt,
            }
        }
        if (reusedEmbedding) {
            return {
                ok: true as const,
                result: {
                    requested: true,
                    generated: true,
                    durationMs: Date.now() - startedAt,
                    embedding: reusedEmbedding,
                },
            }
        }
        if (params.deps.request?.signal?.aborted) {
            return {
                ok: false,
                stage: 'generate' as const,
                error: params.deps.request.signal.reason,
                durationMs: Date.now() - startedAt,
            }
        }
        try {
            const embedding =
                await params.deps.services.openRouter.generateEmbedding(
                    normalizedQueryText,
                    params.deps.aiBillingWorkflow.getRequestUserActionBillingContext(
                        {
                            request: params.deps.request,
                            userId: params.deps.userId!,
                        },
                    ),
                )
            persistSearchQueryEmbedding({
                semanticQueryText: normalizedQueryText,
                embedding,
                deps: params.deps,
            })
            return {
                ok: true as const,
                result: {
                    requested: true,
                    generated: true,
                    durationMs: Date.now() - startedAt,
                    embedding,
                },
            }
        } catch (error) {
            return {
                ok: false,
                stage: 'generate' as const,
                error,
                durationMs: Date.now() - startedAt,
            }
        }
    })()

    return {
        normalizedQueryText,
        promise,
    }
}

async function consumeSpeculativeQueryEmbedding(params: {
    handle: SpeculativeQueryEmbeddingHandle
    deps: FunctionHandlerDeps
}): Promise<PlannedSemanticEmbeddingResult> {
    params.deps.request?.signal?.throwIfAborted()
    const outcome = await params.handle.promise
    params.deps.request?.signal?.throwIfAborted()
    if (outcome.ok) {
        return outcome.result
    }
    if (outcome.stage === 'cache_read') {
        throw outcome.error
    }
    if (isAiBillingError(outcome.error)) {
        throw outcome.error
    }
    const failureReason = getEmbeddingFailureReason(outcome.error)
    if (failureReason === 'generation_failed') {
        params.deps.services.logger.warn(
            'Failed to generate semantic query embedding; falling back to lexical retrieval',
            { error: outcome.error },
        )
        params.deps.services.backendSentry.captureException(outcome.error, {
            context: 'search:semantic-query-embedding-lexical-fallback',
        })
    }
    return {
        requested: true,
        generated: false,
        durationMs: outcome.durationMs,
        failureReason,
    }
}

const generateDeferredSemanticAnchorEmbeddings = async (params: {
    inputs: SemanticAnchorEmbeddingInput[]
    deps: FunctionHandlerDeps
}): Promise<{
    result: PlannedSemanticAnchorEmbeddingResult
    qualityDegraded: boolean
}> => {
    const texts = params.inputs.map((input) => input.text)
    const startedAt = Date.now()

    try {
        const embeddings =
            await params.deps.services.openRouter.generateEmbeddings(
                texts,
                params.deps.aiBillingWorkflow.getRequestUserActionBillingContext(
                    {
                        request: params.deps.request,
                        userId: params.deps.userId!,
                    },
                ),
            )
        const anchorEmbeddings = params.inputs.flatMap((input, index) => {
            const embedding = embeddings[index]
            return Array.isArray(embedding) && embedding.length > 0
                ? [
                      {
                          key: input.key,
                          kind: input.kind,
                          text: input.text,
                          weight: input.weight,
                          embedding,
                      },
                  ]
                : []
        })
        const durationMs = Date.now() - startedAt

        return {
            result: {
                anchorEmbeddings,
                debug: {
                    requested: true,
                    generated: anchorEmbeddings.length > 0,
                    count: anchorEmbeddings.length,
                    texts,
                    durationMs,
                    ...(anchorEmbeddings.length === 0
                        ? { failureReason: 'generation_failed' as const }
                        : {}),
                },
            },
            qualityDegraded: anchorEmbeddings.length === 0,
        }
    } catch (error) {
        const failureReason = getEmbeddingFailureReason(error)
        if (failureReason === 'generation_failed') {
            params.deps.services.logger.warn(
                'Failed to generate escalated semantic anchor embeddings; preserving query-only retrieval',
                { error },
            )
            params.deps.services.backendSentry.captureException(error, {
                context:
                    'search:semantic-anchor-retrieval-confidence-generation-fallback',
                extras: { anchorCount: params.inputs.length },
            })
        }

        return {
            result: {
                debug: {
                    requested: true,
                    generated: false,
                    count: 0,
                    texts,
                    durationMs: Date.now() - startedAt,
                    failureReason,
                },
            },
            qualityDegraded: true,
        }
    }
}

async function generatePlannedSearchEmbeddings(params: {
    compiledSearchPlan: CompiledSearchPlan
    originalQueryText?: string
    strictIntentApplied?: boolean
    intentConfidence?: SearchIntentConfidence
    phraseGroups?: SearchPhraseGroup[]
    forceSemanticAnchorsUpfront?: boolean
    speculativeQueryEmbedding?: SpeculativeQueryEmbeddingHandle
    deps: FunctionHandlerDeps
}): Promise<PlannedSearchEmbeddingsResult> {
    const anchorCandidates =
        params.strictIntentApplied === true
            ? selectSemanticAnchorEmbeddingInputs({
                  phraseGroups: params.phraseGroups,
              })
            : []
    const anchorEligibility = resolveSemanticAnchorEligibility({
        query: params.originalQueryText,
        strictIntentApplied: params.strictIntentApplied,
        intentConfidence: params.intentConfidence,
        candidateCount: anchorCandidates.length,
        mode: getSemanticAnchorEligibilityMode(),
    })
    const semanticQueryText =
        params.compiledSearchPlan.semanticQueryText?.trim()
    if (!semanticQueryText) {
        return {
            query: {
                requested: false,
                generated: false,
                durationMs: 0,
                failureReason: 'missing_semantic_query',
            },
            anchors: {},
            anchorEligibility,
            qualityDegraded: false,
            strategy: 'query_only',
        }
    }

    const normalizedSemanticQueryText =
        normalizeSpeculativeEmbeddingQueryText(semanticQueryText)
    const matchingSpeculativeQueryEmbedding =
        params.speculativeQueryEmbedding?.normalizedQueryText ===
        normalizedSemanticQueryText
            ? params.speculativeQueryEmbedding
            : undefined
    const resolveQueryEmbedding =
        (): Promise<PlannedSemanticEmbeddingResult> =>
            matchingSpeculativeQueryEmbedding
                ? consumeSpeculativeQueryEmbedding({
                      handle: matchingSpeculativeQueryEmbedding,
                      deps: params.deps,
                  })
                : generatePlannedSemanticQueryEmbedding({
                      compiledSearchPlan: params.compiledSearchPlan,
                      deps: params.deps,
                  })

    const anchorInputs = anchorEligibility.eligible
        ? anchorCandidates.slice(
              0,
              getSemanticAnchorEmbeddingLimit(anchorEligibility),
          )
        : []
    if (
        params.forceSemanticAnchorsUpfront !== true &&
        anchorEligibility.mode === 'retrieval_confidence' &&
        anchorEligibility.reason === 'high_confidence_multi_concept' &&
        anchorInputs.length > 0
    ) {
        const query = await resolveQueryEmbedding()
        return {
            query,
            anchors: {},
            anchorEligibility,
            qualityDegraded:
                query.requested === true && query.generated === false,
            strategy: 'query_only',
            deferredAnchorInputs: anchorInputs,
        }
    }
    if (anchorInputs.length === 0) {
        const query = await resolveQueryEmbedding()
        return {
            query,
            anchors: {},
            anchorEligibility,
            qualityDegraded:
                query.requested === true && query.generated === false,
            strategy: 'query_only',
        }
    }

    const anchorTexts = anchorInputs.map((input) => input.text)
    if (matchingSpeculativeQueryEmbedding) {
        params.deps.request?.signal?.throwIfAborted()
        const uniqueAnchorTexts = [
            ...new Set(
                anchorTexts.filter(
                    (text) =>
                        normalizeSpeculativeEmbeddingQueryText(text) !==
                        normalizedSemanticQueryText,
                ),
            ),
        ]
        const anchorsStartedAt = Date.now()
        const queryPromise = resolveQueryEmbedding()
        const anchorEmbeddingsPromise: Promise<
            | {
                  ok: true
                  embeddingByText: Map<string, number[]>
                  durationMs: number
              }
            | { ok: false; error: unknown; durationMs: number }
        > =
            uniqueAnchorTexts.length === 0
                ? Promise.resolve({
                      ok: true as const,
                      embeddingByText: new Map<string, number[]>(),
                      durationMs: 0,
                  })
                : params.deps.services.openRouter
                      .generateEmbeddings(
                          uniqueAnchorTexts,
                          params.deps.aiBillingWorkflow.getRequestUserActionBillingContext(
                              {
                                  request: params.deps.request,
                                  userId: params.deps.userId!,
                              },
                          ),
                      )
                      .then(
                          (embeddings) => ({
                              ok: true as const,
                              embeddingByText: new Map(
                                  uniqueAnchorTexts.map((text, index) => [
                                      text,
                                      embeddings[index],
                                  ]),
                              ),
                              durationMs: Date.now() - anchorsStartedAt,
                          }),
                          (error: unknown) => ({
                              ok: false as const,
                              error,
                              durationMs: Date.now() - anchorsStartedAt,
                          }),
                      )
        const [queryOutcome, anchorOutcome] = await Promise.allSettled([
            queryPromise,
            anchorEmbeddingsPromise,
        ])
        if (queryOutcome.status === 'rejected') {
            throw queryOutcome.reason
        }
        const query = queryOutcome.value
        const anchorResult =
            anchorOutcome.status === 'fulfilled'
                ? anchorOutcome.value
                : {
                      ok: false as const,
                      error: anchorOutcome.reason,
                      durationMs: Date.now() - anchorsStartedAt,
                  }
        if (!anchorResult.ok) {
            if (isAiBillingError(anchorResult.error)) {
                throw anchorResult.error
            }
            const failureReason = getEmbeddingFailureReason(anchorResult.error)
            if (failureReason === 'generation_failed') {
                params.deps.services.logger.warn(
                    'Failed to generate semantic anchor embeddings; falling back to query-only embedding',
                    { error: anchorResult.error },
                )
                params.deps.services.backendSentry.captureException(
                    anchorResult.error,
                    {
                        context:
                            'search:combined-embedding-query-only-fallback',
                        extras: {
                            anchorCount: anchorInputs.length,
                            embeddingTextCount: uniqueAnchorTexts.length,
                        },
                    },
                )
            }
            return {
                query,
                anchors: {
                    debug: {
                        requested: true,
                        generated: false,
                        count: 0,
                        texts: anchorTexts,
                        durationMs: anchorResult.durationMs,
                        failureReason,
                    },
                },
                anchorEligibility,
                qualityDegraded: true,
                strategy: query.generated ? 'query_only' : 'separate_parallel',
            }
        }
        const anchorEmbeddings = anchorInputs.flatMap((input) => {
            const embedding =
                normalizeSpeculativeEmbeddingQueryText(input.text) ===
                normalizedSemanticQueryText
                    ? query.embedding
                    : anchorResult.embeddingByText.get(input.text)
            return Array.isArray(embedding) && embedding.length > 0
                ? [
                      {
                          key: input.key,
                          kind: input.kind,
                          text: input.text,
                          weight: input.weight,
                          embedding,
                      },
                  ]
                : []
        })
        return {
            query,
            anchors: {
                anchorEmbeddings,
                debug: {
                    requested: true,
                    generated: anchorEmbeddings.length > 0,
                    count: anchorEmbeddings.length,
                    texts: anchorEmbeddings.map((anchor) => anchor.text),
                    durationMs: anchorResult.durationMs,
                    ...(anchorEmbeddings.length === 0
                        ? { failureReason: 'generation_failed' as const }
                        : {}),
                },
            },
            anchorEligibility,
            qualityDegraded: !query.generated,
            strategy: 'separate_parallel',
        }
    }

    const requestedTexts = [semanticQueryText, ...anchorTexts]
    const uniqueTexts = [...new Set(requestedTexts)]
    const startedAt = Date.now()

    try {
        const embeddings =
            await params.deps.services.openRouter.generateEmbeddings(
                uniqueTexts,
                params.deps.aiBillingWorkflow.getRequestUserActionBillingContext(
                    {
                        request: params.deps.request,
                        userId: params.deps.userId!,
                    },
                ),
            )
        const durationMs = Date.now() - startedAt
        const embeddingByText = new Map(
            uniqueTexts.map((text, index) => [text, embeddings[index]]),
        )
        const queryEmbedding = embeddingByText.get(semanticQueryText)
        if (Array.isArray(queryEmbedding) && queryEmbedding.length > 0) {
            persistSearchQueryEmbedding({
                semanticQueryText,
                embedding: queryEmbedding,
                deps: params.deps,
            })
        }
        const anchorEmbeddings = anchorInputs.flatMap((input) => {
            const embedding = embeddingByText.get(input.text)
            return Array.isArray(embedding) && embedding.length > 0
                ? [
                      {
                          key: input.key,
                          kind: input.kind,
                          text: input.text,
                          weight: input.weight,
                          embedding,
                      },
                  ]
                : []
        })

        return {
            query: {
                requested: true,
                generated:
                    Array.isArray(queryEmbedding) && queryEmbedding.length > 0,
                durationMs,
                embedding:
                    Array.isArray(queryEmbedding) && queryEmbedding.length > 0
                        ? queryEmbedding
                        : undefined,
                ...(!Array.isArray(queryEmbedding) ||
                queryEmbedding.length === 0
                    ? { failureReason: 'generation_failed' as const }
                    : {}),
            },
            anchors: {
                anchorEmbeddings,
                debug: {
                    requested: true,
                    generated: anchorEmbeddings.length > 0,
                    count: anchorEmbeddings.length,
                    texts: anchorEmbeddings.map((anchor) => anchor.text),
                    durationMs,
                    ...(anchorEmbeddings.length === 0
                        ? { failureReason: 'generation_failed' as const }
                        : {}),
                },
            },
            anchorEligibility,
            qualityDegraded:
                !Array.isArray(queryEmbedding) || queryEmbedding.length === 0,
            strategy: 'combined_batch',
        }
    } catch (error) {
        if (isAiBillingError(error)) {
            throw error
        }
        const failureReason = getEmbeddingFailureReason(error)
        if (failureReason === 'generation_failed') {
            params.deps.services.logger.warn(
                'Failed to generate combined semantic search embeddings; falling back to query-only embedding',
                { error },
            )
            params.deps.services.backendSentry.captureException(error, {
                context: 'search:combined-embedding-query-only-fallback',
                extras: {
                    anchorCount: anchorInputs.length,
                    embeddingTextCount: uniqueTexts.length,
                },
            })
        }

        const query =
            failureReason === 'generation_failed'
                ? await generatePlannedSemanticQueryEmbedding({
                      compiledSearchPlan: params.compiledSearchPlan,
                      deps: params.deps,
                  })
                : {
                      requested: true,
                      generated: false,
                      durationMs: Date.now() - startedAt,
                      failureReason,
                  }

        return {
            query,
            anchors: {
                debug: {
                    requested: true,
                    generated: false,
                    count: 0,
                    texts: anchorTexts,
                    durationMs: Date.now() - startedAt,
                    failureReason,
                },
            },
            anchorEligibility,
            qualityDegraded: true,
            strategy: query.generated ? 'query_only' : 'combined_batch',
        }
    }
}

const collectRpcResultScores = (
    rows: HybridSearchRow[],
): SearchRetrievalDebugResultScore[] => {
    const seenResultIds = new Set<string>()
    const resultScores: SearchRetrievalDebugResultScore[] = []

    for (const row of rows) {
        const payload =
            row.payload && typeof row.payload === 'object'
                ? (row.payload as Record<string, unknown>)
                : null
        const resultId =
            typeof payload?.id === 'string' ? payload.id : undefined
        if (!resultId || seenResultIds.has(resultId)) {
            continue
        }

        seenResultIds.add(resultId)
        const ranking =
            payload?.rankingDebug &&
            typeof payload.rankingDebug === 'object' &&
            !Array.isArray(payload.rankingDebug)
                ? (payload.rankingDebug as SearchRankingDebug)
                : undefined
        resultScores.push({
            resultId,
            contentId: resultId,
            ftsScore: row.fts_score ?? 0,
            vectorScore: row.vector_score ?? 0,
            ...(ranking ? { ranking } : {}),
        })
    }

    return resultScores
}

// Retrieval reports which of these words each ranked result's chunks contain,
// only for queries long enough for the coverage boost.
const getRankingCoverageTerms = (queryText: string | undefined): string[] => {
    const terms = getLexicalCoverageTerms(queryText)
    return terms.length >= LEXICAL_COVERAGE_MIN_QUERY_TERMS ? terms : []
}

const mapRankingOnlySearchRows = (
    rows: HybridSearchRow[],
): Omit<SearchExecutionResult, 'extraEntities'> => {
    const results: ContentEntity[] = []
    const chunkMatches: SearchChunkMatch[] = []
    const rankingMatchedChunksByResultId: Record<
        string,
        RankingMatchedChunk[]
    > = {}
    const seenResultIds = new Set<string>()
    const seenChunkMatchKeys = new Set<string>()

    for (const row of rows) {
        const payload =
            row.payload && typeof row.payload === 'object'
                ? (row.payload as Record<string, unknown>)
                : undefined
        const resultId =
            typeof payload?.id === 'string' ? payload.id : undefined
        const contentEntityId =
            typeof payload?.contentId === 'string'
                ? payload.contentId
                : undefined
        const type =
            typeof payload?.type === 'string' ? payload.type : undefined
        if (!resultId || !contentEntityId || !type) {
            throw new Error('Ranking-only search returned an invalid candidate')
        }

        const rawMatches = Array.isArray(row.matched_source_content_matches)
            ? row.matched_source_content_matches
            : []

        if (!seenResultIds.has(resultId)) {
            seenResultIds.add(resultId)
            results.push(payload as unknown as ContentEntity)
        }
        for (const rawMatch of rawMatches) {
            if (!rawMatch || typeof rawMatch !== 'object') {
                continue
            }
            const match = rawMatch as Record<string, unknown>
            const sourceContentEntityId =
                typeof match.sourceContentEntityId === 'string'
                    ? match.sourceContentEntityId
                    : undefined
            if (!sourceContentEntityId) {
                continue
            }
            if (typeof match.searchChunkId === 'string') {
                const matchedChunks = (rankingMatchedChunksByResultId[
                    resultId
                ] ??= [])
                matchedChunks.push({
                    searchChunkId: match.searchChunkId,
                    isTitle: match.type === 'title',
                })
            }
            const key = `${resultId}:${sourceContentEntityId}`
            if (seenChunkMatchKeys.has(key)) {
                continue
            }
            seenChunkMatchKeys.add(key)
            chunkMatches.push({
                resultId,
                contentEntityId,
                sourceContentEntityId,
                namedEntityEvidence: parseNamedEntitySearchEvidence(
                    payload?.namedEntityEvidence,
                ).filter(
                    (evidence) =>
                        evidence.sourceContentEntityId ===
                        sourceContentEntityId,
                ),
                evidenceScore:
                    typeof match.evidenceScore === 'number'
                        ? match.evidenceScore
                        : undefined,
                contributionScore:
                    typeof match.contributionScore === 'number'
                        ? match.contributionScore
                        : undefined,
            })
        }
    }

    return {
        results,
        referencedEntities: [],
        referencedTags: [],
        referencesByContentEntityId: {},
        chunkMatches,
        rankingMatchedChunksByResultId,
        resultScores: collectRpcResultScores(rows),
    }
}

/** The filter arguments shared by every search RPC, including the scope RPC. */
const buildSearchFilterRpcParams = (
    filters: PreparedSearchRequest['searchParams']['filters'],
) => {
    const contentTypeScope = moveIncludedContentTypesToFilter({
        contentTypes: filters.contentTypes,
        scopeExpression: filters.scopeExpression,
    })

    return {
        p_view_ids: filters.viewIds ?? [],
        p_include_user_library: filters.includeUserLibrary,
        p_scope_expression: contentTypeScope.scopeExpression,
        p_tag_ids: filters.tag_ids,
        p_tag_match_strategy: filters.tagMatchStrategy,
        p_content_types: contentTypeScope.contentTypes,
        p_content_entity_ids: filters.contentEntityIds ?? [],
        p_time_start:
            filters.timeRange.start != null
                ? getNowIso(filters.timeRange.start)
                : undefined,
        p_time_end:
            filters.timeRange.end != null
                ? getNowIso(filters.timeRange.end)
                : undefined,
        ...(filters.sortBy != null ? { p_sort_by: filters.sortBy } : {}),
        p_date_basis: filters.dateBasis ?? 'saved',
    }
}

const buildSpeculativeQdrantScopePayload = (params: {
    userId: string
    filters: PreparedSearchRequest['searchParams']['filters']
    namedEntityRetrieval?: PreparedSearchRequest['searchParams']['namedEntityRetrieval']
}): Record<string, unknown> => ({
    p_user_id: params.userId,
    ...buildSearchFilterRpcParams(params.filters),
    p_ranking_config: {
        ...(params.filters.mediaIntent != null
            ? { mediaIntent: params.filters.mediaIntent }
            : {}),
        ...(params.filters.siteDomains?.length
            ? { siteDomains: params.filters.siteDomains }
            : {}),
        ...(params.namedEntityRetrieval?.entities.length
            ? { namedEntityRetrieval: params.namedEntityRetrieval }
            : {}),
    },
})

const startSpeculativeQdrantSearchScope = (params: {
    userId: string
    filters: PreparedSearchRequest['searchParams']['filters']
    deps: FunctionHandlerDeps
    existingScope?: PreResolvedQdrantSearchScope
}): PreResolvedQdrantSearchScope | undefined => {
    if (
        (params.filters.namedEntityIds?.length ?? 0) > 0 ||
        params.deps.storage?.searchQdrant == null ||
        typeof params.deps.services?.search?.executeSearchRpc !== 'function' ||
        params.deps.request?.signal?.aborted ||
        getEnv('MEMEX_SERVICE_ROLE_KEY').trim().length === 0 ||
        resolveSearchRetrievalBackend(
            params.userId,
            getSearchRetrievalConfiguration(),
        ) !== 'qdrant'
    ) {
        return undefined
    }
    const scopePayload = buildSpeculativeQdrantScopePayload({
        userId: params.userId,
        filters: params.filters,
    })
    if (
        canUseDirectQdrantUserScope(scopePayload, {
            enabled: params.deps.searchWorkflow.directQdrantUserScopeEnabled,
        })
    ) {
        return undefined
    }
    const scopeKey = buildQdrantSearchScopeKey(scopePayload)
    if (params.existingScope?.scopeKey === scopeKey) {
        return params.existingScope
    }
    const authContext = getDirectRpcAuthContext(params.deps)
    const outcomePromise: Promise<
        { ok: true; scope: QdrantContentScope } | { ok: false; error: unknown }
    > = params.deps.services.search
        .executeSearchRpc({
            apiUrl: getSearchRouting(params.deps).restUrl,
            rpcName: 'qdrant_search_content_scope_v1',
            apiKey: authContext.apiKey,
            authorizationHeader: authContext.authorizationHeader,
            payload: { p_search_params: scopePayload },
        })
        .then(
            (scopeMetadata) => ({
                ok: true as const,
                scope: compileQdrantSearchScope(scopeMetadata),
            }),
            (error: unknown) => ({
                ok: false as const,
                error,
            }),
        )

    return {
        scopeKey,
        resolve: async () => {
            const outcome = await outcomePromise
            if (!outcome.ok) {
                throw outcome.error
            }
            return outcome.scope
        },
    }
}

const executeLexicalSearchRpcDirect = async (
    prepared: PreparedSearchRequest,
    deps: FunctionHandlerDeps,
    options?: {
        includeNotes?: SearchIncludeNotesOption
        rankingOnly?: boolean
        rankingCandidateLimit?: number
        onRetrievalTiming?: (timing: SearchRetrievalTiming) => void
        preResolvedScope?: PreResolvedQdrantSearchScope
        pageMembershipCheck?: boolean
    },
): Promise<Omit<SearchExecutionResult, 'extraEntities'>> => {
    const authContext = getDirectRpcAuthContext(deps)

    const {
        queryText,
        peopleSearchTerms,
        queryTextMatchMode = 'OR',
        filters,
        anchorGroups,
        phraseGroups,
    } = prepared.searchParams
    const searchQueryText =
        typeof queryText === 'string'
            ? buildSearchQueryText(queryText, queryTextMatchMode)
            : undefined
    const rankingConfig = applySearchRankingExperimentConfig(
        resolveHybridSearchRankingConfig({
            queryText,
            queryTextMatchMode,
            strictIntentApplied: prepared.searchParams.strictIntentApplied,
            hasQueryEmbedding: false,
            contentTypes: filters.contentTypes,
            mediaIntent: filters.mediaIntent,
        }),
    )
    const shouldIncludeStrictIntentEvidence =
        prepared.searchParams.strictIntentApplied === true
    const serializedAnchorGroups = shouldIncludeStrictIntentEvidence
        ? serializeSearchAnchorGroups(anchorGroups)
        : undefined
    const serializedPhraseGroups = shouldIncludeStrictIntentEvidence
        ? serializeSearchPhraseGroups(phraseGroups)
        : undefined
    const rpcRankingConfig = withStrictIntentRankingConfig({
        rankingConfig,
        strictIntentApplied: prepared.searchParams.strictIntentApplied,
        anchorGroups,
        phraseGroups,
    })
    const prePaginationCoverageConfig =
        options?.rankingOnly ||
        prepared.searchParams.enableExperimentalCoverageRanking !== true
            ? undefined
            : getSearchPrePaginationCoverageConfig({
                  query: queryText,
                  matchMode: queryTextMatchMode,
                  sortBy: filters.sortBy,
                  anchorGroups,
                  peopleSearchTerms,
                  rewriteClassification:
                      prepared.searchParams.searchRewrite?.debug?.decision
                          ?.classification,
              })
    const outputRankingConfig = options?.rankingOnly
        ? {
              ...rpcRankingConfig,
              internalOutputMode: 'ranking',
              internalCoverageTerms: getRankingCoverageTerms(queryText),
              ...(options.rankingCandidateLimit != null
                  ? { internalCandidateLimit: options.rankingCandidateLimit }
                  : {}),
          }
        : {
              ...rpcRankingConfig,
              ...(prePaginationCoverageConfig ?? {}),
          }

    const payload: Record<string, unknown> = {
        p_user_id: prepared.userId,
        p_query_text:
            typeof searchQueryText === 'string' && searchQueryText.length > 0
                ? searchQueryText
                : undefined,
        p_query_text_match_mode: queryTextMatchMode,
        p_people_search_terms: peopleSearchTerms,
        p_anchor_groups: serializedAnchorGroups,
        p_phrase_groups: serializedPhraseGroups,
        ...buildSearchFilterRpcParams(filters),
        p_offset: prepared.offset,
        p_limit: prepared.limit,
        p_relevance_threshold: prepared.searchParams.relevanceThreshold,
        p_ranking_config: {
            ...outputRankingConfig,
            mediaIntent: filters.mediaIntent,
            siteDomains: filters.siteDomains,
        },
        p_include_notes: normalizeIncludeNotesForRpc(options?.includeNotes),
    }
    const pageMembershipCheckApplied =
        options?.rankingOnly === true &&
        options.pageMembershipCheck === true &&
        canUseDirectQdrantUserScope(payload, {
            enabled: deps.searchWorkflow.directQdrantUserScopeEnabled,
        }) &&
        canRankWithPageMembershipCheck(payload)
    if (pageMembershipCheckApplied) {
        payload.p_ranking_config = {
            ...(payload.p_ranking_config as Record<string, unknown>),
            internalPageMembershipCheck: true,
        }
    }
    const responseBody = await executeSearchRetrievalRpc(
        deps,
        {
            apiUrl: getSearchRouting(deps).restUrl,
            rpcName: 'lexical_search_v2',
            apiKey: authContext.apiKey,
            authorizationHeader: authContext.authorizationHeader,
            payload,
        },
        options?.onRetrievalTiming,
        options?.preResolvedScope,
    )

    if (!Array.isArray(responseBody)) {
        throw new Error(
            'lexical_search_v2 RPC returned an invalid response shape',
        )
    }

    if (options?.rankingOnly) {
        return {
            ...mapRankingOnlySearchRows(responseBody as HybridSearchRow[]),
            pageMembershipCheckApplied,
        }
    }

    return {
        ...mapHybridSearchRowsToContentEntities(
            responseBody as HybridSearchRow[],
            prepared.projection,
        ),
        resultScores: collectRpcResultScores(responseBody as HybridSearchRow[]),
    }
}

const executeHybridSearchRpcDirect = async (
    prepared: PreparedSearchRequest,
    deps: FunctionHandlerDeps,
    options?: {
        includeNotes?: SearchIncludeNotesOption
        rankingOnly?: boolean
        rankingCandidateLimit?: number
        onRetrievalTiming?: (timing: SearchRetrievalTiming) => void
        noQuery?: boolean
        preResolvedScope?: PreResolvedQdrantSearchScope
    },
): Promise<Omit<SearchExecutionResult, 'extraEntities'>> => {
    const authContext = getDirectRpcAuthContext(deps)

    const {
        queryEmbedding,
        queryText,
        peopleSearchTerms,
        queryTextMatchMode = 'OR',
        filters,
        anchorGroups,
        phraseGroups,
        anchorEmbeddings,
    } = prepared.searchParams
    const searchQueryText =
        typeof queryText === 'string'
            ? buildSearchQueryText(queryText, queryTextMatchMode)
            : undefined
    const rankingConfig = applySearchRankingExperimentConfig(
        resolveHybridSearchRankingConfig({
            queryText,
            queryTextMatchMode,
            strictIntentApplied: prepared.searchParams.strictIntentApplied,
            hasQueryEmbedding: queryEmbedding != null,
            contentTypes: filters.contentTypes,
            mediaIntent: filters.mediaIntent,
        }),
    )
    const shouldIncludeStrictIntentEvidence =
        prepared.searchParams.strictIntentApplied === true
    const serializedAnchorGroups = shouldIncludeStrictIntentEvidence
        ? serializeSearchAnchorGroups(anchorGroups)
        : undefined
    const serializedPhraseGroups = shouldIncludeStrictIntentEvidence
        ? serializeSearchPhraseGroups(phraseGroups)
        : undefined
    const serializedAnchorEmbeddings = shouldIncludeStrictIntentEvidence
        ? serializeSearchAnchorEmbeddings(anchorEmbeddings)
        : undefined
    const rpcRankingConfig = withStrictIntentRankingConfig({
        rankingConfig,
        strictIntentApplied: prepared.searchParams.strictIntentApplied,
        anchorGroups,
        phraseGroups,
        anchorEmbeddings,
    })
    const prePaginationCoverageConfig =
        options?.rankingOnly ||
        prepared.searchParams.enableExperimentalCoverageRanking !== true
            ? undefined
            : getSearchPrePaginationCoverageConfig({
                  query: queryText,
                  matchMode: queryTextMatchMode,
                  sortBy: filters.sortBy,
                  anchorGroups,
                  peopleSearchTerms,
                  rewriteClassification:
                      prepared.searchParams.searchRewrite?.debug?.decision
                          ?.classification,
              })
    const outputRankingConfig = options?.rankingOnly
        ? {
              ...rpcRankingConfig,
              internalOutputMode: 'ranking',
              internalCoverageTerms: getRankingCoverageTerms(queryText),
              ...(options.rankingCandidateLimit != null
                  ? { internalCandidateLimit: options.rankingCandidateLimit }
                  : {}),
          }
        : {
              ...rpcRankingConfig,
              ...(prePaginationCoverageConfig ?? {}),
          }

    const rewriteIntent =
        prepared.searchParams.searchRewrite?.debug?.heuristicRewriteResult
    const lexicalCandidateConceptGroups =
        !options?.noQuery &&
        prepared.searchParams.strictIntentApplied === true &&
        rewriteIntent
            ? buildLexicalCandidateConceptGroups(rewriteIntent)
            : undefined
    const hybridRankingConfig = {
        ...outputRankingConfig,
        mediaIntent: filters.mediaIntent,
        siteDomains: filters.siteDomains,
        ...(lexicalCandidateConceptGroups
            ? { lexicalCandidateConceptGroups }
            : {}),
    }
    const responseBody = await executeSearchRetrievalRpc(
        deps,
        {
            apiUrl: getSearchRouting(deps).restUrl,
            apiKey: authContext.apiKey,
            authorizationHeader: authContext.authorizationHeader,
            rpcName: 'hybrid_search_v2',
            payload: {
                p_user_id: prepared.userId,
                p_query_embedding: options?.noQuery
                    ? undefined
                    : queryEmbedding
                      ? toPgVector(queryEmbedding)
                      : undefined,
                p_query_text: options?.noQuery
                    ? undefined
                    : typeof searchQueryText === 'string' &&
                        searchQueryText.length > 0
                      ? searchQueryText
                      : undefined,
                p_query_text_match_mode: options?.noQuery
                    ? undefined
                    : queryTextMatchMode,
                p_people_search_terms: options?.noQuery
                    ? undefined
                    : peopleSearchTerms,
                p_anchor_groups: options?.noQuery
                    ? undefined
                    : serializedAnchorGroups,
                p_phrase_groups: options?.noQuery
                    ? undefined
                    : serializedPhraseGroups,
                p_anchor_embeddings: options?.noQuery
                    ? undefined
                    : serializedAnchorEmbeddings,
                ...buildSearchFilterRpcParams(filters),
                p_offset: prepared.offset,
                p_limit: prepared.limit,
                p_relevance_threshold: options?.noQuery
                    ? undefined
                    : prepared.searchParams.relevanceThreshold,
                p_ranking_config: options?.noQuery
                    ? filters.siteDomains?.length
                        ? { siteDomains: filters.siteDomains }
                        : undefined
                    : {
                          ...hybridRankingConfig,
                          ...(queryEmbedding &&
                          prepared.searchParams.namedEntityRetrieval?.entities
                              .length
                              ? {
                                    namedEntityRetrieval:
                                        prepared.searchParams
                                            .namedEntityRetrieval,
                                }
                              : {}),
                      },
                p_include_notes: normalizeIncludeNotesForRpc(
                    options?.includeNotes,
                ),
            },
        },
        options?.onRetrievalTiming,
        options?.noQuery ? undefined : options?.preResolvedScope,
    )

    if (!Array.isArray(responseBody)) {
        throw new Error(
            'hybrid_search_v2 RPC returned an invalid response shape',
        )
    }

    if (options?.rankingOnly) {
        return mapRankingOnlySearchRows(responseBody as HybridSearchRow[])
    }

    return {
        ...mapHybridSearchRowsToContentEntities(
            responseBody as HybridSearchRow[],
            prepared.projection,
        ),
        resultScores: collectRpcResultScores(responseBody as HybridSearchRow[]),
    }
}

const getRequestScopedPageInteractionsStorage = (
    deps: FunctionHandlerDeps,
): FunctionHandlerDeps['storage']['pageInteractions'] => {
    const retrievalAuth = getDirectRpcAuthContext(deps)
    let authorizationHeader = getRequestAuthorizationHeader(deps.request)
    let apiKey = getRequestApiKey(deps.request)

    if (!authorizationHeader || !apiKey) {
        authorizationHeader = retrievalAuth.authorizationHeader
        apiKey = retrievalAuth.apiKey
    }

    const routing = getSearchRouting(deps)
    const userScopedDb = createClient<BackendDatabase>(
        routing.publicUrl,
        apiKey,
        {
            auth: {
                persistSession: false,
                autoRefreshToken: false,
            },
            global: {
                fetch: routing.clientFetch(fetch),
                headers: {
                    Authorization: authorizationHeader,
                },
            },
        },
    )
    return deps.searchRuntimeWorkflow.createScopedPageInteractionsStorage(
        deps,
        userScopedDb,
        (params) =>
            executeSearchRetrievalRpc(deps, {
                ...params,
                apiUrl: getSearchRouting(deps).restUrl,
                ...retrievalAuth,
            }),
    )
}

const stripTranscriptPayloadFromEntity = (
    entity: ContentEntity,
): ContentEntity => {
    const stripTranscript = (value: Record<string, unknown>) => {
        const { transcript: _transcript, ...withoutTranscript } = value
        return withoutTranscript
    }
    const rawMedia =
        entity.type === 'tiktok'
            ? normalizeTiktokMediaEntries(entity as TiktokContentEntity)
            : getContentEntityValue(entity, 'media')
    const media = Array.isArray(rawMedia)
        ? rawMedia.map((entry) => {
              if (!entry || typeof entry !== 'object') {
                  return entry
              }
              const strippedEntry = stripTranscript(
                  entry as Record<string, unknown>,
              )
              return Array.isArray(strippedEntry.segments)
                  ? {
                        ...strippedEntry,
                        segments: strippedEntry.segments.map((segment) =>
                            segment && typeof segment === 'object'
                                ? stripTranscript(
                                      segment as Record<string, unknown>,
                                  )
                                : segment,
                        ),
                    }
                  : strippedEntry
          })
        : undefined
    const rawTakes = getContentEntityValue(entity, 'takes')
    const takes = Array.isArray(rawTakes)
        ? rawTakes.map((take) =>
              take && typeof take === 'object'
                  ? stripTranscript(take as Record<string, unknown>)
                  : take,
          )
        : undefined

    if (!media && !takes) {
        return entity
    }

    return {
        ...entity,
        ...(media ? { media } : {}),
        ...(takes ? { takes } : {}),
    } as ContentEntity
}

const stripTranscriptPayloadsFromResults = (
    results: ContentEntity[] | undefined,
): ContentEntity[] => (results ?? []).map(stripTranscriptPayloadFromEntity)

export const compactSearchResultEntity = <T extends ContentEntity>(
    entity: T,
): T => {
    const compactEntity = { ...entity }
    for (const field of STREAM_RESULT_ENTITY_OMITTED_FIELDS) {
        Reflect.deleteProperty(compactEntity, field)
    }

    if ('media' in compactEntity && Array.isArray(compactEntity.media)) {
        return {
            ...compactEntity,
            media: compactEntity.media.map((media) => {
                if (!media || typeof media !== 'object') {
                    return media
                }

                const compactMedia = { ...media }
                Reflect.deleteProperty(compactMedia, 'description')
                Reflect.deleteProperty(compactMedia, 'segments')
                Reflect.deleteProperty(compactMedia, 'transcript')
                return compactMedia
            }),
        }
    }

    return compactEntity
}

const compactCachedSessionEntity = <T extends ContentEntity>(entity: T): T =>
    compactSearchResultEntity(stripTranscriptPayloadFromEntity(entity) as T)

const normalizeTwitterEntityMedia = <T extends ContentEntity>(entity: T): T => {
    if (entity.type !== 'twitter') {
        return entity
    }

    return {
        ...entity,
        media: normalizeTwitterMediaEntries(entity.media),
    } as T
}

const normalizeTiktokEntityMedia = <T extends ContentEntity>(entity: T): T => {
    if (entity.type !== 'tiktok') {
        return entity
    }

    return {
        ...entity,
        media: normalizeTiktokMediaEntries(entity),
    } as T
}

const hasTwitterVideos = (entity: TweetContentEntity): boolean =>
    extractTwitterVideoMediaEntries(entity).length > 0

const hasTwitterImages = (entity: TweetContentEntity): boolean =>
    extractTwitterImageMediaEntries(entity).length > 0

const applySearchMediaIntentFilters = (
    results: ContentEntity[],
    mediaIntent?: SearchMediaIntentFilters,
): ContentEntity[] => {
    if (!mediaIntent) {
        return results
    }

    return results.filter((entity) => {
        if (entity.type !== 'twitter') {
            return true
        }

        const tweet = entity as TweetContentEntity
        if (mediaIntent.twitterHasVideo && !hasTwitterVideos(tweet)) {
            return false
        }
        if (mediaIntent.twitterHasImage && !hasTwitterImages(tweet)) {
            return false
        }

        return true
    })
}

const isAnnotationMemoryStyleSearchQuery = (query?: string): boolean => {
    const trimmedQuery = query?.trim()
    return trimmedQuery
        ? ANNOTATION_MEMORY_QUERY_PATTERNS.some((pattern) =>
              pattern.test(trimmedQuery),
          )
        : false
}

const isGenericMemoryStyleSearchQuery = (query?: string): boolean => {
    const trimmedQuery = query?.trim()
    return trimmedQuery
        ? GENERIC_MEMORY_QUERY_PATTERNS.some((pattern) =>
              pattern.test(trimmedQuery),
          )
        : false
}

const isImageMemoryStyleSearchQuery = (query?: string): boolean => {
    const trimmedQuery = query?.trim()
    return trimmedQuery
        ? IMAGE_MEMORY_QUERY_PATTERNS.some((pattern) =>
              pattern.test(trimmedQuery),
          )
        : false
}

const isPodcastMemoryStyleSearchQuery = (query?: string): boolean => {
    const trimmedQuery = query?.trim()
    return trimmedQuery
        ? PODCAST_MEMORY_QUERY_PATTERNS.some((pattern) =>
              pattern.test(trimmedQuery),
          )
        : false
}

const resolveDetectedSearchFilters = (
    inputContentTypes: string[] | undefined,
    originalQueryText: string,
    rewriteResult: SearchRewriteResult,
): {
    contentTypes: ContentType[]
    mediaIntent?: SearchMediaIntentFilters
} => {
    const hasExplicitContentTypes = (inputContentTypes?.length ?? 0) > 0
    const explicitContentTypes = (inputContentTypes ?? []) as ContentType[]
    const hasAnnotationMemoryIntent =
        isAnnotationMemoryStyleSearchQuery(originalQueryText)
    let contentTypes = hasExplicitContentTypes
        ? explicitContentTypes
        : hasAnnotationMemoryIntent
          ? (['annotation'] as ContentType[])
          : normalizeRewriteDetectedContentTypes(
                rewriteResult.detectedContentTypes,
            )
    const isImageMemoryQuery = isImageMemoryStyleSearchQuery(originalQueryText)
    const isPodcastMemoryQuery =
        isPodcastMemoryStyleSearchQuery(originalQueryText)

    if (
        !hasExplicitContentTypes &&
        !hasAnnotationMemoryIntent &&
        !EXPLICIT_YOUTUBE_INTENT_PATTERN.test(originalQueryText) &&
        contentTypes.length === 1 &&
        contentTypes[0] === 'youtube'
    ) {
        contentTypes = []
    }

    if (
        !hasExplicitContentTypes &&
        !hasAnnotationMemoryIntent &&
        !EXPLICIT_WEB_INTENT_PATTERN.test(originalQueryText) &&
        contentTypes.length === 1 &&
        contentTypes[0] === 'web'
    ) {
        contentTypes = []
    }

    if (
        !hasExplicitContentTypes &&
        !hasAnnotationMemoryIntent &&
        isImageMemoryQuery
    ) {
        contentTypes = ['image', 'twitter']
    }

    if (!hasExplicitContentTypes && isPodcastMemoryQuery) {
        contentTypes = ['youtube']
    }

    if (
        !hasExplicitContentTypes &&
        !isImageMemoryQuery &&
        contentTypes.length === 1 &&
        contentTypes[0] === 'image'
    ) {
        contentTypes = []
    }

    if (
        !hasExplicitContentTypes &&
        isGenericMemoryStyleSearchQuery(originalQueryText) &&
        contentTypes.length === 1 &&
        contentTypes[0] === 'web'
    ) {
        contentTypes = []
    }

    const hasAmbiguousRewriteContentTypes =
        !hasExplicitContentTypes &&
        contentTypes.length === AMBIGUOUS_REWRITE_CONTENT_TYPES.length &&
        AMBIGUOUS_REWRITE_CONTENT_TYPES.every((contentType) =>
            contentTypes.includes(contentType),
        )

    if (hasAmbiguousRewriteContentTypes) {
        return {
            contentTypes: [],
        }
    }

    // An empty media filter would force ordinary tweets to load full
    // entities before reranking, even though there is no media to check.
    if (
        !contentTypes.includes('twitter') ||
        (!isImageMemoryQuery &&
            !rewriteResult.mediaIntent?.twitterHasImage &&
            !rewriteResult.mediaIntent?.twitterHasVideo)
    ) {
        return {
            contentTypes,
        }
    }

    return {
        contentTypes,
        mediaIntent: {
            ...rewriteResult.mediaIntent,
            ...(isImageMemoryQuery ? { twitterHasImage: true } : {}),
        },
    }
}

const resolveIntentAwareSearchText = (
    originalQueryText: string,
    rewriteResult: SearchRewriteResult,
): {
    queryText: string
    queryTextMatchMode: SearchQueryTextMatchMode
    strictIntentApplied: boolean
    anchorGroups?: SearchAnchorGroup[]
    phraseGroups?: SearchPhraseGroup[]
} => {
    const strictSearchQuery = buildStrictSearchQueryText(rewriteResult)
    if (
        strictSearchQuery.strictIntentApplied &&
        typeof strictSearchQuery.queryText === 'string' &&
        strictSearchQuery.queryText.length > 0
    ) {
        return {
            queryText: strictSearchQuery.queryText,
            queryTextMatchMode: strictSearchQuery.queryTextMatchMode,
            strictIntentApplied: true,
            anchorGroups: rewriteResult.anchorGroups,
            phraseGroups: rewriteResult.phraseGroups,
        }
    }

    const rewrittenQueryText = rewriteResult.embeddingQuery.trim()

    return {
        queryText:
            rewrittenQueryText.length > 0
                ? rewrittenQueryText
                : originalQueryText,
        queryTextMatchMode: 'OR',
        strictIntentApplied: false,
        anchorGroups: rewriteResult.anchorGroups,
        phraseGroups: rewriteResult.phraseGroups,
    }
}

const applyRewriteIntentHeuristics = (
    originalQueryText: string,
    rewriteResult: SearchRewriteResult,
): SearchRewriteResult => {
    const heuristicIntent = applySearchIntentHeuristics({
        originalQuery: originalQueryText,
        embeddingQuery: rewriteResult.embeddingQuery,
        intent: rewriteResult,
    })

    return {
        ...rewriteResult,
        ...heuristicIntent,
        embeddingQuery: rewriteResult.queryIntent
            ? rewriteResult.embeddingQuery
            : heuristicIntent.embeddingQuery,
    }
}

const createDeterministicSearchRewrite = (
    queryText: string,
): SearchRewriteResult => ({
    embeddingQuery: queryText.trim(),
    detectedContentTypes: [],
})

const createSearchRewriteMetadata = (params: {
    status: SearchRewriteMetadata['status']
    warning?: SearchRewriteWarning
    originalQuery: string
    failureReason?: string
    decision: ResolvedSearchRewriteDecision
    cache?: SearchRewriteCacheDiagnostic
    llmRewriteResult?: SearchRewriteResult
    normalizedRewriteResult?: SearchRewriteResult
    heuristicRewriteResult: SearchRewriteResult
    timings?: NonNullable<SearchRetrievalDebug['searchRewrite']>['timings']
}): SearchRewriteMetadata => ({
    status: params.status,
    warning: params.warning,
    debug: {
        status: params.status,
        warning: params.warning,
        originalQuery: params.originalQuery,
        failureReason: params.failureReason,
        decision: params.decision,
        cache: params.cache,
        timings: params.timings,
        llmRewriteResult: params.llmRewriteResult,
        normalizedRewriteResult: params.normalizedRewriteResult,
        heuristicRewriteResult: params.heuristicRewriteResult,
        versions: getSearchRewritePipelineVersions(),
    },
})

const resolveSearchRewritePlanning = async (params: {
    logger: FunctionHandlerDeps['services']['logger']
    backendSentry: FunctionHandlerDeps['services']['backendSentry']
    queryText: string
    shouldRewriteQuery: boolean
    decision: ResolvedSearchRewriteDecision
    billingContext: OpenRouterBillingContext
    openRouter: {
        rewriteSearchQuery?: (
            query: string,
            billingContext: OpenRouterBillingContext,
        ) => Promise<SearchRewriteResult>
        translateQuery?: (
            query: string,
            billingContext: OpenRouterBillingContext,
        ) => Promise<string>
    }
    cache?: SearchRewriteCacheContext
    deferProviderRewriteOnCacheMiss?: boolean
    classifyQuery?: () => Promise<JevSearchClassification>
}): Promise<SearchRewritePlanningResult> => {
    const planningStartedAt = Date.now()
    const timings: Omit<
        NonNullable<
            NonNullable<SearchRetrievalDebug['searchRewrite']>['timings']
        >,
        'totalMs'
    > = {}
    const createPlanningMetadata = (
        metadataParams: Omit<
            Parameters<typeof createSearchRewriteMetadata>[0],
            'timings'
        >,
    ): SearchRewriteMetadata =>
        createSearchRewriteMetadata({
            ...metadataParams,
            timings: {
                ...timings,
                totalMs: Date.now() - planningStartedAt,
            },
        })
    const deterministicRewriteResult = createDeterministicSearchRewrite(
        params.queryText,
    )
    const buildRewriteFailureFallback = (
        error: unknown,
        jevClassification?: JevSearchClassification,
    ): SearchRewritePlanningResult => {
        if (timings.providerMs == null) {
            timings.providerMs =
                Date.now() - (providerStartedAt ?? planningStartedAt)
        }
        const missingConfig = isMissingOpenRouterConfigError(error)
        const warning: SearchRewriteWarning = missingConfig
            ? 'search_rewrite_unavailable'
            : 'search_rewrite_failed'
        const status: SearchRewriteMetadata['status'] = missingConfig
            ? 'llm_unavailable_fallback'
            : 'llm_failed_fallback'
        const failureReason = normalizeSearchError(error)

        params.logger.warn(
            'Search rewrite failed; falling back to deterministic query cleanup',
            { error, failureReason },
        )
        if (!missingConfig) {
            params.backendSentry.captureException(error, {
                context: 'search:rewrite-deterministic-fallback',
                extras: { failureReason },
            })
        }

        const normalizationStartedAt = Date.now()
        const heuristicRewriteResult = applyRewriteIntentHeuristics(
            params.queryText,
            deterministicRewriteResult,
        )
        timings.normalizationMs = Date.now() - normalizationStartedAt

        return {
            rewriteResult: heuristicRewriteResult,
            plannerApplied: false,
            ...(jevClassification ? { jevClassification } : {}),
            metadata: createPlanningMetadata({
                status,
                warning,
                originalQuery: params.queryText,
                decision: params.decision,
                failureReason,
                cache: cacheDiagnostic,
                heuristicRewriteResult,
            }),
        }
    }
    let cacheReadStartedAt: number | undefined
    let providerStartedAt: number | undefined
    let cacheWriteStartedAt: number | undefined

    let cacheDiagnostic: SearchRewriteCacheDiagnostic | undefined
    if (params.cache) {
        cacheDiagnostic = {
            status: 'miss',
            key: params.cache.key,
        }
        let cachedRewrite: CachedSearchRewriteEntry | null = null
        try {
            cacheReadStartedAt = Date.now()
            cachedRewrite = await params.cache.read()
            timings.cacheReadMs = Date.now() - cacheReadStartedAt
        } catch (error) {
            if (timings.cacheReadMs == null) {
                timings.cacheReadMs =
                    Date.now() - (cacheReadStartedAt ?? planningStartedAt)
            }
            cacheDiagnostic = {
                status: 'read_failed',
                key: params.cache.key,
            }
            params.logger.warn(
                'Failed to read search rewrite cache; continuing with provider rewrite',
                { error },
            )
            params.backendSentry.captureException(error, {
                context: 'search:rewrite-cache-read-fallback',
                extras: {
                    userId: params.cache.userId,
                    cacheKey: params.cache.key,
                    searchMode: params.cache.searchMode,
                },
            })
        }

        if (cachedRewrite) {
            const normalizedRewriteResult = normalizeSearchRewriteResult(
                cachedRewrite.rewriteResult,
            )
            let jevClassification = cachedRewrite.jevClassification
            let expiresAt = cachedRewrite.expiresAt
            if (!jevClassification && params.classifyQuery) {
                providerStartedAt = Date.now()
                jevClassification = await params.classifyQuery()
                const classificationMs = Date.now() - providerStartedAt
                timings.providerMs = classificationMs
                timings.classificationMs = classificationMs
                try {
                    cacheWriteStartedAt = Date.now()
                    expiresAt = await params.cache.write({
                        rewriteResult: normalizedRewriteResult,
                        jevClassification,
                    })
                    timings.cacheWriteMs = Date.now() - cacheWriteStartedAt
                } catch (error) {
                    if (timings.cacheWriteMs == null) {
                        timings.cacheWriteMs =
                            Date.now() -
                            (cacheWriteStartedAt ?? planningStartedAt)
                    }
                    params.logger.warn(
                        'Failed to refresh search rewrite cache with Jev classification; continuing with cached rewrite',
                        { error },
                    )
                    params.backendSentry.captureException(error, {
                        context: 'search:rewrite-cache-jev-backfill-fallback',
                        extras: {
                            userId: params.cache.userId,
                            cacheKey: params.cache.key,
                            searchMode: params.cache.searchMode,
                        },
                    })
                }
            }
            const normalizationStartedAt = Date.now()
            const heuristicRewriteResult = applyRewriteIntentHeuristics(
                params.queryText,
                normalizedRewriteResult,
            )
            timings.normalizationMs = Date.now() - normalizationStartedAt

            return {
                rewriteResult: heuristicRewriteResult,
                plannerApplied: true,
                ...(jevClassification ? { jevClassification } : {}),
                metadata: createPlanningMetadata({
                    status: 'llm_succeeded',
                    originalQuery: params.queryText,
                    decision: {
                        ...params.decision,
                        effectiveAction: 'rewrite',
                        ...(params.shouldRewriteQuery
                            ? {}
                            : { cacheHitPreventedSkip: true }),
                    },
                    cache: {
                        status: 'hit',
                        key: params.cache.key,
                        expiresAt,
                    },
                    llmRewriteResult: cachedRewrite.rewriteResult,
                    normalizedRewriteResult,
                    heuristicRewriteResult,
                }),
            }
        }
    }

    if (!params.shouldRewriteQuery) {
        const normalizationStartedAt = Date.now()
        const heuristicRewriteResult = applyRewriteIntentHeuristics(
            params.queryText,
            deterministicRewriteResult,
        )
        timings.normalizationMs = Date.now() - normalizationStartedAt

        return {
            rewriteResult: heuristicRewriteResult,
            plannerApplied: false,
            metadata: createPlanningMetadata({
                status: 'not_requested',
                originalQuery: params.queryText,
                decision: params.decision,
                cache: cacheDiagnostic,
                heuristicRewriteResult,
            }),
        }
    }

    if (params.deferProviderRewriteOnCacheMiss) {
        const normalizationStartedAt = Date.now()
        const heuristicRewriteResult = applyRewriteIntentHeuristics(
            params.queryText,
            deterministicRewriteResult,
        )
        timings.normalizationMs = Date.now() - normalizationStartedAt

        return {
            rewriteResult: heuristicRewriteResult,
            plannerApplied: false,
            metadata: createPlanningMetadata({
                status: 'not_requested',
                originalQuery: params.queryText,
                decision: {
                    ...params.decision,
                    effectiveAction: 'skip',
                    retrievalFirst: true,
                },
                cache: cacheDiagnostic,
                heuristicRewriteResult,
            }),
        }
    }

    if (typeof params.openRouter.rewriteSearchQuery === 'function') {
        const startedAt = Date.now()
        providerStartedAt = startedAt
        const rewritePromise = Promise.resolve()
            .then(() =>
                params.openRouter.rewriteSearchQuery!(
                    params.queryText,
                    params.billingContext,
                ),
            )
            .finally(() => {
                timings.rewriteMs = Date.now() - startedAt
            })
        const jevPromise = params.classifyQuery
            ? Promise.resolve()
                  .then(() => params.classifyQuery!())
                  .finally(() => {
                      timings.classificationMs = Date.now() - startedAt
                  })
            : Promise.resolve(undefined)
        const [rewriteOutcome, jevOutcome] = await Promise.allSettled([
            rewritePromise,
            jevPromise,
        ])
        timings.providerMs = Date.now() - startedAt
        if (rewriteOutcome.status === 'rejected') {
            if (isAiBillingError(rewriteOutcome.reason)) {
                throw rewriteOutcome.reason
            }
            if (jevOutcome.status === 'rejected') {
                throw jevOutcome.reason
            }
            return buildRewriteFailureFallback(
                rewriteOutcome.reason,
                jevOutcome.value,
            )
        }
        if (jevOutcome.status === 'rejected') {
            throw jevOutcome.reason
        }

        const { fallback: rewriteFallback, ...llmRewriteResult } =
            rewriteOutcome.value
        if (rewriteFallback) {
            const primaryFailureReason = normalizeSearchError(
                rewriteFallback.primaryError,
            )
            params.logger.warn(
                'Search rewrite primary model failed; succeeded with fallback model',
                {
                    primaryModel: rewriteFallback.primaryModel,
                    fallbackModel: rewriteFallback.fallbackModel,
                    error: rewriteFallback.primaryError,
                    primaryFailureReason,
                },
            )
            params.backendSentry.captureException(
                rewriteFallback.primaryError,
                {
                    context: 'search:rewrite-model-fallback',
                    tags: {
                        degraded: 'true',
                        primaryModel: rewriteFallback.primaryModel,
                        fallbackModel: rewriteFallback.fallbackModel,
                    },
                    extras: {
                        primaryModel: rewriteFallback.primaryModel,
                        fallbackModel: rewriteFallback.fallbackModel,
                        failureReason: primaryFailureReason,
                    },
                },
            )
        }
        const jevClassification = jevOutcome.value
        const normalizationStartedAt = Date.now()
        const normalizedRewriteResult =
            normalizeSearchRewriteResult(llmRewriteResult)
        const heuristicRewriteResult = applyRewriteIntentHeuristics(
            params.queryText,
            normalizedRewriteResult,
        )
        timings.normalizationMs = Date.now() - normalizationStartedAt
        if (params.cache) {
            try {
                cacheWriteStartedAt = Date.now()
                const expiresAt = await params.cache.write({
                    rewriteResult: normalizedRewriteResult,
                    jevClassification,
                })
                timings.cacheWriteMs = Date.now() - cacheWriteStartedAt
                cacheDiagnostic = {
                    status: cacheDiagnostic?.status ?? 'miss',
                    key: params.cache.key,
                    expiresAt,
                }
            } catch (error) {
                if (timings.cacheWriteMs == null) {
                    timings.cacheWriteMs =
                        Date.now() - (cacheWriteStartedAt ?? planningStartedAt)
                }
                cacheDiagnostic = {
                    status: 'write_failed',
                    key: params.cache.key,
                }
                params.logger.warn(
                    'Failed to write search rewrite cache; continuing with uncached rewrite',
                    { error },
                )
                params.backendSentry.captureException(error, {
                    context: 'search:rewrite-cache-write-fallback',
                    extras: {
                        userId: params.cache.userId,
                        cacheKey: params.cache.key,
                        searchMode: params.cache.searchMode,
                    },
                })
            }
        }

        return {
            rewriteResult: heuristicRewriteResult,
            plannerApplied: true,
            ...(jevClassification ? { jevClassification } : {}),
            metadata: createPlanningMetadata({
                status: 'llm_succeeded',
                originalQuery: params.queryText,
                decision: params.decision,
                cache: cacheDiagnostic,
                llmRewriteResult,
                normalizedRewriteResult,
                heuristicRewriteResult,
            }),
        }
    }

    if (typeof params.openRouter.translateQuery === 'function') {
        const startedAt = Date.now()
        providerStartedAt = startedAt
        const translatePromise = Promise.resolve()
            .then(() =>
                params.openRouter.translateQuery!(
                    params.queryText,
                    params.billingContext,
                ),
            )
            .finally(() => {
                timings.rewriteMs = Date.now() - startedAt
            })
        const jevPromise = params.classifyQuery
            ? Promise.resolve()
                  .then(() => params.classifyQuery!())
                  .finally(() => {
                      timings.classificationMs = Date.now() - startedAt
                  })
            : Promise.resolve(undefined)
        const [translateOutcome, jevOutcome] = await Promise.allSettled([
            translatePromise,
            jevPromise,
        ])
        timings.providerMs = Date.now() - startedAt
        if (translateOutcome.status === 'rejected') {
            if (isAiBillingError(translateOutcome.reason)) {
                throw translateOutcome.reason
            }
            if (jevOutcome.status === 'rejected') {
                throw jevOutcome.reason
            }
            return buildRewriteFailureFallback(
                translateOutcome.reason,
                jevOutcome.value,
            )
        }
        if (jevOutcome.status === 'rejected') {
            throw jevOutcome.reason
        }

        const legacyRewriteResult = {
            embeddingQuery: translateOutcome.value,
            detectedContentTypes: [],
        }
        const jevClassification = jevOutcome.value
        const normalizationStartedAt = Date.now()
        const normalizedRewriteResult =
            normalizeSearchRewriteResult(legacyRewriteResult)
        const heuristicRewriteResult = applyRewriteIntentHeuristics(
            params.queryText,
            normalizedRewriteResult,
        )
        timings.normalizationMs = Date.now() - normalizationStartedAt

        return {
            rewriteResult: heuristicRewriteResult,
            plannerApplied: true,
            ...(jevClassification ? { jevClassification } : {}),
            metadata: createPlanningMetadata({
                status: 'legacy_translate_succeeded',
                originalQuery: params.queryText,
                decision: params.decision,
                cache: cacheDiagnostic,
                llmRewriteResult: legacyRewriteResult,
                normalizedRewriteResult,
                heuristicRewriteResult,
            }),
        }
    }

    const normalizationStartedAt = Date.now()
    const heuristicRewriteResult = applyRewriteIntentHeuristics(
        params.queryText,
        deterministicRewriteResult,
    )
    timings.normalizationMs = Date.now() - normalizationStartedAt

    return {
        rewriteResult: heuristicRewriteResult,
        plannerApplied: false,
        metadata: createPlanningMetadata({
            status: 'deterministic_only',
            originalQuery: params.queryText,
            decision: params.decision,
            cache: cacheDiagnostic,
            heuristicRewriteResult,
        }),
    }
}

export type HybridSearchInput = SearchContentInput
export type HybridSearchResult = SearchContentResult

export type { IndexContentResult } from './index-content'
export { indexContent, indexContentOptions } from './index-content'

export interface SearchContentInput {
    query?: string
    parseQueryOperators?: boolean
    siteDomains?: string[]
    searchSessionId?: string
    rewriteQuery?: boolean
    forceFullQueryProcessing?: boolean
    debugSearchRetrieval?: boolean
    searchMode?: 'lexical' | 'hybrid'
    enableExperimentalCoverageRanking?: boolean
    includeChunkContext?: boolean
    twitterBotDashboardTid?: string
    demoSlug?: string
    publicToken?: string
    viewIds?: string[]
    includeFields?: string[]
    excludeFields?: string[]
    tagName?: string
    tagId?: string
    tag?: string
    tag_ids?: string[]
    tagMatchStrategy?: 'AND' | 'OR'
    dateFrom?: string
    dateTo?: string
    timeRange?: { start?: number; end?: number }
    contentTypes?: PersistedContentEntityType[]
    contentEntityIds?: string[]
    namedEntityIds?: string[]
    scopeExpression?: ViewExpression
    includeUserLibrary?: boolean
    dateBasis?: SearchDateBasis
    sortBy?: 'date-asc' | 'date-desc'
    offset?: number
    limit?: number
    includeNotes?: SearchIncludeNotesOption
    relevanceThreshold?: number
}

const normalizeIncludeNotesForRpc = (
    includeNotes: SearchIncludeNotesOption | undefined,
): boolean | { personal: boolean; social: boolean; excludePrivate?: true } => {
    if (includeNotes === true) {
        return true
    }

    if (includeNotes == null || includeNotes === false) {
        return {
            personal: false,
            social: false,
        }
    }

    return {
        personal: includeNotes.personal === true,
        social: includeNotes.social === true,
        ...(includeNotes.excludePrivate === true
            ? { excludePrivate: true }
            : {}),
    }
}

export interface SearchContentResult {
    results: ContentEntity[]
    extraEntities?: ContentEntity[]
    chunkMatches?: Array<{
        resultId: string
        contentEntityId: string
        sourceContentEntityId: string
    }>
    error?: string
    meta?: SearchContentMeta
}

export interface SearchContentMeta {
    offset: number
    limit: number
    returnedCount: number
    hasMore?: boolean
    nextOffset?: number
    searchSessionId?: string
    searchSessionExpiresAt?: string
    searchSessionReused?: boolean
    searchQueryEventId?: string
    baseResultIds?: string[]
    searchRewriteStatus?: SearchRewriteMetadata['status']
    searchRewriteWarning?: SearchRewriteMetadata['warning']
    searchQualityWarning?: SearchQualityWarning
    rerankApplied: boolean
    usageMicrosCharged: number
    remainingUsageBalance: {
        usageBalancePaygMicros: number
        usageBalanceSubscriptionMicros: number
        total: number
    }
    retrievalDebug?: SearchRetrievalDebug
}

export type { PreparedSearchRequest, SearchResultProjection }
export { buildSearchMeta, normalizeSearchError }

async function resolveNamedEntitySearchAccess(
    input: SearchContentInput,
    deps: FunctionHandlerDeps,
    userId: string,
): Promise<boolean> {
    const enabled = await deps.searchRuntimeWorkflow.isFeatureEnabledForUser(
        { storage: { user: deps.storage.user } },
        userId,
        NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID,
    )
    deps.request?.signal?.throwIfAborted()
    if (!enabled && input.namedEntityIds?.length) {
        throw new FeatureFlagAccessError(NAMED_ENTITY_INDEXING_FEATURE_FLAG_ID)
    }
    return enabled
}

/**
 * The preparation of a keyword-mode search, which skips query rewriting and
 * embeddings but still looks up the keyword rules of saved views in Qdrant.
 */
const prepareLexicalSearchRequest = async (
    input: SearchContentInput,
    deps: FunctionHandlerDeps,
    userId: string,
    namedEntityIndexingEnabled: boolean | undefined,
): Promise<PreparedSearchRequest> => {
    const { requiresServerSideSearchPrep: _, ...prepared } =
        await new SearchRequestPreparationLogic({
            userId,
            getTagIdsByName: (resolvedUserId, tagNames) =>
                deps.storage.pageInteractions.getTagIdsByName(
                    resolvedUserId,
                    tagNames,
                ),
        }).prepareSearchRequestBase(input)
    if (!namedEntityIndexingEnabled) {
        prepared.searchParams.peopleSearchTerms = []
    }
    prepared.searchParams.filters =
        await deps.searchWorkflow.resolveSearchFilterViewKeywords({
            userId,
            filters: prepared.searchParams.filters,
        })
    return prepared
}

type PrepareSearchRequestOptions = {
    deferUncertainRewrite?: boolean
    namedEntityIndexingEnabled?: boolean
    speculativePrefetchSlot?: SpeculativeSearchPrefetchSlot
    existingQueryEmbedding?: SpeculativeQueryEmbeddingHandle
    existingScope?: PreResolvedQdrantSearchScope
    onPreparationTimings?: SearchPreparationTimingsCallback
}

export function prepareSearchRequestEffect(
    input: SearchContentInput,
    deps: FunctionHandlerDeps,
    options?: PrepareSearchRequestOptions,
): Effect.Effect<PreparedSearchRequest, unknown> {
    return Effect.gen(function* () {
        const preparationStartedAt = Date.now()
        const { services, userId, storage } = deps
        if (!userId) {
            return yield* Effect.fail(new Error('User not authenticated'))
        }

        const basePreparationStartedAt = Date.now()
        const basePrepared = yield* Effect.tryPromise({
            try: () =>
                new SearchRequestPreparationLogic({
                    userId,
                    getTagIdsByName: (resolvedUserId, tagNames) =>
                        storage.pageInteractions.getTagIdsByName(
                            resolvedUserId,
                            tagNames,
                        ),
                }).prepareSearchRequestBase(input),
            catch: (error) => error,
        })
        basePrepared.searchParams.filters = yield* Effect.tryPromise({
            try: () =>
                deps.searchWorkflow.resolveSearchFilterViewKeywords({
                    userId,
                    filters: basePrepared.searchParams.filters,
                }),
            catch: (error) => error,
        })
        const basePreparationMs = Date.now() - basePreparationStartedAt
        let rewritePreparationMs = 0
        let deterministicPlanningMs = 0

        let resolvedContentTypes =
            basePrepared.searchParams.filters.contentTypes
        let mediaIntent: SearchMediaIntentFilters | undefined
        const queryText = basePrepared.searchParams.queryText
        let resolvedQueryText = queryText
        let resolvedQueryTextMatchMode =
            basePrepared.searchParams.queryTextMatchMode ?? 'OR'
        let strictIntentApplied = basePrepared.searchParams.strictIntentApplied
        let intentConfidence = basePrepared.searchParams.intentConfidence
        let anchorGroups = basePrepared.searchParams.anchorGroups
        let phraseGroups = basePrepared.searchParams.phraseGroups
        let compiledSearchPlan: CompiledSearchPlan | undefined
        let searchRewrite: SearchRewriteMetadata | undefined
        let queryDateFilter: SearchRewriteResult['dateFilter']
        let namedEntityMentions: NamedEntityQueryMention[] | undefined

        yield* Effect.try({
            try: () => deps.request?.signal?.throwIfAborted(),
            catch: (error) => error,
        })
        const isHybridNonEmptyQuery =
            Boolean(queryText) && basePrepared.searchMode === 'hybrid'
        const namedEntityIndexingEnabledPromise =
            options?.namedEntityIndexingEnabled == null &&
            (isHybridNonEmptyQuery ||
                basePrepared.searchParams.peopleSearchTerms.length > 0 ||
                input.namedEntityIds?.length)
                ? suppressUnhandledRejection(
                      resolveNamedEntitySearchAccess(input, deps, userId),
                  )
                : undefined
        const normalizedRawQueryText = queryText
            ? normalizeSpeculativeEmbeddingQueryText(queryText)
            : ''
        const speculativeQueryEmbedding:
            | SpeculativeQueryEmbeddingHandle
            | undefined =
            isHybridNonEmptyQuery &&
            basePrepared.requiresServerSideSearchPrep &&
            normalizedRawQueryText.length > 0 &&
            typeof services.openRouter?.generateEmbedding === 'function'
                ? options?.existingQueryEmbedding?.normalizedQueryText ===
                  normalizedRawQueryText
                    ? options.existingQueryEmbedding
                    : startSpeculativeQueryEmbedding({
                          semanticQueryText: normalizedRawQueryText,
                          deps,
                      })
                : undefined
        const speculativeScope: PreResolvedQdrantSearchScope | undefined =
            isHybridNonEmptyQuery
                ? startSpeculativeQdrantSearchScope({
                      userId,
                      filters: basePrepared.searchParams.filters,
                      deps,
                      existingScope: options?.existingScope,
                  })
                : undefined

        if (basePrepared.requiresServerSideSearchPrep && queryText) {
            const rewritePreparationStartedAt = Date.now()
            const legacyShouldRewrite =
                isLikelyNaturalLanguageSearchQuery(queryText) ||
                countSearchQueryTerms(queryText) > 1
            const rewriteDecision = resolveSearchRewriteDecision({
                query: queryText,
                mode: getSearchRewriteDecisionMode(),
                explicitRewrite: input.rewriteQuery,
                legacyShouldRewrite,
                contentTypes: input.contentTypes,
            })
            const shouldRewriteQuery =
                rewriteDecision.effectiveAction === 'rewrite'
            const shouldCheckCacheBeforeSelectiveSkip =
                input.rewriteQuery == null &&
                rewriteDecision.mode === 'selective' &&
                rewriteDecision.classification === 'skip'
            const rewriteCache =
                input.rewriteQuery !== false &&
                !isReadOnlyDemoSearch(deps) &&
                isSearchRewriteCacheEnabled() &&
                (shouldRewriteQuery || shouldCheckCacheBeforeSelectiveSkip)
                    ? yield* Effect.tryPromise({
                          try: () =>
                              buildSearchRewriteCacheContext({
                                  deps,
                                  userId,
                                  queryText,
                                  searchMode: basePrepared.searchMode,
                                  contentTypes: input.contentTypes,
                              }),
                          catch: (error) => error,
                      })
                    : undefined
            const billingContext =
                deps.aiBillingWorkflow.getRequestUserActionBillingContext({
                    request: deps.request,
                    userId,
                })
            const deferProviderRewriteOnCacheMiss =
                options?.deferUncertainRewrite === true &&
                input.rewriteQuery == null &&
                rewriteDecision.mode === 'selective' &&
                rewriteDecision.classification === 'uncertain'
            const canClassifyWithJev = yield* hasJevKeyEffect(deps)
            const rewritePlanning = yield* Effect.tryPromise({
                try: () =>
                    resolveSearchRewritePlanning({
                        logger: services.logger,
                        backendSentry: services.backendSentry,
                        queryText,
                        shouldRewriteQuery,
                        decision: rewriteDecision,
                        billingContext,
                        openRouter: services.openRouter,
                        cache: rewriteCache,
                        deferProviderRewriteOnCacheMiss,
                        classifyQuery: canClassifyWithJev
                            ? () =>
                                  deps.searchWorkflow.classifyJev({
                                      query: queryText,
                                      billingContext,
                                      signal: deps.request?.signal,
                                  })
                            : undefined,
                    }),
                catch: (error) => error,
            })
            const jevClassification = rewritePlanning.jevClassification
            const normalizedRewrite =
                rewritePlanning.metadata.debug?.normalizedRewriteResult
            const rewriteForHeuristics = isSearchRewriteResult(
                normalizedRewrite,
            )
                ? normalizedRewrite
                : rewritePlanning.rewriteResult
            const resolvedRewriteIntent = jevClassification
                ? applyRewriteIntentHeuristics(queryText, {
                      ...rewriteForHeuristics,
                      queryIntent: jevClassification.queryIntent,
                      detectedContentTypes:
                          jevClassification.detectedContentTypes,
                      mediaIntent: jevClassification.mediaIntent,
                  })
                : rewritePlanning.rewriteResult
            namedEntityMentions =
                rewritePlanning.metadata.status === 'llm_succeeded'
                    ? normalizeNamedEntityQueryMentions(
                          resolvedRewriteIntent.namedEntityMentions,
                      )
                    : undefined
            queryDateFilter = resolvedRewriteIntent.dateFilter
            if (
                rewriteDecision.reason === 'retrieval_time_frame' &&
                !queryDateFilter
            ) {
                return yield* Effect.fail(
                    new Error(
                        'Could not resolve the search time frame. Please select the dates in the date filter.',
                    ),
                )
            }
            const rewriteDebug = rewritePlanning.metadata.debug
            if (jevClassification && !rewriteDebug) {
                return yield* Effect.fail(
                    new Error('Search rewrite debug metadata missing'),
                )
            }
            searchRewrite =
                jevClassification && rewriteDebug
                    ? {
                          ...rewritePlanning.metadata,
                          debug: {
                              ...rewriteDebug,
                              heuristicRewriteResult: resolvedRewriteIntent,
                              jevClassification: {
                                  model: jevClassification.model,
                                  source: jevClassification.source,
                                  probabilities:
                                      jevClassification.probabilities,
                              },
                          },
                      }
                    : rewritePlanning.metadata
            rewritePreparationMs = Date.now() - rewritePreparationStartedAt

            const deterministicPlanningStartedAt = Date.now()
            const detectedFilters = resolveDetectedSearchFilters(
                input.contentTypes,
                queryText,
                resolvedRewriteIntent,
            )
            resolvedContentTypes = detectedFilters.contentTypes
            mediaIntent = detectedFilters.mediaIntent
            const resolvedIntentAwareSearchText = resolveIntentAwareSearchText(
                queryText,
                resolvedRewriteIntent,
            )
            resolvedQueryText = resolvedIntentAwareSearchText.queryText
            resolvedQueryTextMatchMode =
                resolvedIntentAwareSearchText.queryTextMatchMode
            strictIntentApplied =
                resolvedIntentAwareSearchText.strictIntentApplied
            intentConfidence = resolvedRewriteIntent.intentConfidence
            anchorGroups = resolvedIntentAwareSearchText.anchorGroups
            phraseGroups = resolvedIntentAwareSearchText.phraseGroups
            compiledSearchPlan = buildCompiledSearchPlan({
                originalQueryText: queryText,
                rewriteResult: resolvedRewriteIntent,
                plannerApplied: rewritePlanning.plannerApplied,
            })
            deterministicPlanningMs =
                Date.now() - deterministicPlanningStartedAt
        }

        const {
            requiresServerSideSearchPrep: _requiresServerSideSearchPrep,
            ...prepared
        } = basePrepared

        const resolvedFilters = {
            ...prepared.searchParams.filters,
            contentTypes: resolvedContentTypes,
            mediaIntent,
            timeRange: intersectSearchDateFilter(
                prepared.searchParams.filters.timeRange,
                queryDateFilter,
            ),
        }
        yield* Effect.try({
            try: () => deps.request?.signal?.throwIfAborted(),
            catch: (error) => error,
        })
        const namedEntityIndexingEnabled =
            options?.namedEntityIndexingEnabled ??
            (namedEntityIndexingEnabledPromise
                ? yield* Effect.tryPromise({
                      try: () => namedEntityIndexingEnabledPromise,
                      catch: (error) => error,
                  })
                : false)
        yield* Effect.try({
            try: () => deps.request?.signal?.throwIfAborted(),
            catch: (error) => error,
        })
        const namedEntityLookupTimings: {
            scopeMs?: number
            aliasLookupMs?: number
            contextLookupMs?: number
            mentionCount?: number
            permittedEntityCount?: number
            aliasMatchCount?: number
        } = {}
        let entityResolution:
            | Awaited<ReturnType<QueryNamedEntityResolutionLogic['resolve']>>
            | undefined
        if (
            queryText &&
            prepared.searchMode === 'hybrid' &&
            namedEntityIndexingEnabled
        ) {
            const allowModelResolution =
                input.rewriteQuery !== false && (yield* hasJevKeyEffect(deps))
            entityResolution = yield* Effect.tryPromise({
                try: () =>
                    new QueryNamedEntityResolutionLogic({
                        findCandidates: async (mentions) => {
                            const qdrantNamedEntities =
                                deps.storage.namedEntitiesQdrant
                            if (!qdrantNamedEntities) {
                                throw new Error(
                                    'Qdrant named-entity search is required but QDRANT_URL is not configured',
                                )
                            }
                            const pageInteractions =
                                getRequestScopedPageInteractionsStorage(deps)
                            const scopeStartedAt = Date.now()
                            const permittedEntityIds =
                                await pageInteractions.getScopedNamedEntityIds({
                                    userId,
                                    filters: resolvedFilters,
                                })
                            namedEntityLookupTimings.scopeMs =
                                Date.now() - scopeStartedAt
                            namedEntityLookupTimings.mentionCount =
                                mentions.length
                            namedEntityLookupTimings.permittedEntityCount =
                                permittedEntityIds.length
                            if (permittedEntityIds.length === 0) {
                                return []
                            }
                            const aliasLookupStartedAt = Date.now()
                            const matched =
                                await qdrantNamedEntities.matchQueryMentions({
                                    mentions,
                                    permittedEntityIds,
                                })
                            namedEntityLookupTimings.aliasLookupMs =
                                Date.now() - aliasLookupStartedAt
                            namedEntityLookupTimings.aliasMatchCount =
                                matched.length
                            if (matched.length === 0) {
                                return []
                            }
                            const contextLookupStartedAt = Date.now()
                            const candidates =
                                await pageInteractions.getNamedEntityQueryCandidates(
                                    {
                                        userId,
                                        filters: resolvedFilters,
                                        candidates: matched.map((item) => ({
                                            key: item.mentionKey,
                                            named_entity_id: item.namedEntityId,
                                            matched_alias: item.matchedAlias,
                                            match_method: item.matchMethod,
                                            similarity: item.similarity,
                                        })),
                                    },
                                )
                            namedEntityLookupTimings.contextLookupMs =
                                Date.now() - contextLookupStartedAt
                            return candidates.map((candidate) => ({
                                mentionKey: candidate.mention_key,
                                namedEntityId: candidate.named_entity_id,
                                canonicalName: candidate.canonical_name,
                                kind: candidate.kind as NamedEntityKind,
                                matchedAlias: candidate.matched_alias,
                                matchMethod: candidate.match_method as
                                    | 'exact'
                                    | 'prefix'
                                    | 'fuzzy',
                                similarity: candidate.similarity,
                                description: candidate.context,
                            }))
                        },
                        resolveAmbiguities: (ambiguities) =>
                            deps.searchWorkflow.resolveNamedEntityAmbiguityJev({
                                input: ambiguities,
                                billingContext:
                                    deps.aiBillingWorkflow.getRequestUserActionBillingContext(
                                        {
                                            request: deps.request,
                                            userId,
                                        },
                                    ),
                                signal: deps.request.signal,
                            }),
                    }).resolve({
                        query: queryText,
                        mentions: namedEntityMentions,
                        allowModelResolution,
                        anchorGroups,
                    }),
                catch: (error) => error,
            })
        }

        if (
            entityResolution &&
            namedEntityLookupTimings.scopeMs != null &&
            (getEnv('NODE_ENV') !== 'test' ||
                getEnv('SEARCH_TIMING_LOGS') === 'true')
        ) {
            deps.services.logger.warn('search.named-entity-retrieval', {
                totalMs: entityResolution.durationMs,
                ...namedEntityLookupTimings,
            })
        }

        if (
            entityResolution?.plan.entities.length &&
            compiledSearchPlan &&
            queryText
        ) {
            // Identity qualifiers and relationships remain part of vector relevance.
            compiledSearchPlan = {
                ...compiledSearchPlan,
                semanticQueryText: queryText,
            }
        }

        const resolvedScopeKey = speculativeScope
            ? buildQdrantSearchScopeKey(
                  buildSpeculativeQdrantScopePayload({
                      userId,
                      filters: resolvedFilters,
                      namedEntityRetrieval: entityResolution?.plan,
                  }),
              )
            : undefined
        const reusableSpeculativeScope =
            speculativeScope && speculativeScope.scopeKey === resolvedScopeKey
                ? speculativeScope
                : undefined

        const requestPreparationMs = Date.now() - preparationStartedAt
        options?.onPreparationTimings?.({
            preparationMs: requestPreparationMs,
            rewriteMs: searchRewrite?.debug?.timings?.rewriteMs,
            classificationMs: searchRewrite?.debug?.timings?.classificationMs,
        })

        const preparedResult: PreparedSearchRequest = {
            ...prepared,
            ...(shouldIncludeSearchTimingDebug()
                ? {
                      preparationTimings: {
                          basePreparationMs,
                          rewritePreparationMs,
                          deterministicPlanningMs,
                          requestPreparationMs,
                      },
                  }
                : {}),
            searchParams: {
                ...prepared.searchParams,
                compiledSearchPlan,
                searchRewrite,
                peopleSearchTerms: namedEntityIndexingEnabled
                    ? prepared.searchParams.peopleSearchTerms
                    : [],
                namedEntityRetrieval: entityResolution?.plan,
                namedEntityResolution: entityResolution
                    ? {
                          version: NAMED_ENTITY_QUERY_POLICY_VERSION,
                          requestedMentions: entityResolution.mentions.length,
                          resolvedEntities:
                              entityResolution.plan.entities.length,
                          unresolvedMentions:
                              entityResolution.resolutions.filter(
                                  (resolution) =>
                                      resolution.status === 'unresolved',
                              ).length,
                          durationMs: entityResolution.durationMs,
                      }
                    : undefined,
                queryText: resolvedQueryText,
                queryTextMatchMode: resolvedQueryTextMatchMode,
                strictIntentApplied,
                intentConfidence,
                anchorGroups,
                phraseGroups,
                filters: resolvedFilters,
            },
        }

        const speculativePrefetch: SpeculativeSearchPrefetch | undefined =
            speculativeQueryEmbedding || reusableSpeculativeScope
                ? {
                      queryEmbedding: speculativeQueryEmbedding,
                      scope: reusableSpeculativeScope,
                  }
                : undefined
        if (speculativePrefetch) {
            if (options?.speculativePrefetchSlot) {
                options.speculativePrefetchSlot.prefetch = speculativePrefetch
            }
            speculativePrefetchByPrepared.set(
                preparedResult,
                speculativePrefetch,
            )
            if (compiledSearchPlan) {
                speculativePrefetchByPlan.set(
                    compiledSearchPlan,
                    speculativePrefetch,
                )
            }
        }

        return preparedResult
    })
}

export function prepareSearchRequest(
    input: SearchContentInput,
    deps: FunctionHandlerDeps,
    options?: PrepareSearchRequestOptions,
): Promise<PreparedSearchRequest> {
    return runBoundaryEffect(prepareSearchRequestEffect(input, deps, options), {
        signal: deps.request?.signal,
    })
}

/**
 * Whether a search without extra entities can return its ranking alone,
 * without loading its results.
 */
const canSearchReturnRankingOnly = (
    prepared: PreparedSearchRequest,
    deps: FunctionHandlerDeps,
): boolean =>
    (prepared.searchParams.filters.namedEntityIds?.length ?? 0) === 0 &&
    prepared.searchParams.filters.mediaIntent == null &&
    getEnv('SEARCH_LIGHTWEIGHT_RANKING_MODE') !== 'disabled'

type ExecutePreparedSearchOptions = {
    includeExtraEntities?: boolean
    includeNotes?: SearchIncludeNotesOption
    rankingOnly?: boolean
    rankingCandidateLimit?: number
    /**
     * The caller checks library membership per visible page, so a
     * saved-library Text ranking may skip it.
     */
    pageMembershipCheck?: boolean
    onRetrievalTiming?: (timing: SearchRetrievalTiming) => void
    onExecutionTimings?: SearchExecutionTimingsCallback
    forceSemanticAnchorsUpfront?: boolean
    speculativePrefetch?: SpeculativeSearchPrefetch
}

type ExecutedPreparedSearchOutput = {
    results: SearchResultEntity[]
    extraEntities: ContentEntity[]
    referencedEntities: ContentEntity[]
    referencedTags: TagEntity[]
    referencesByContentEntityId: NonNullable<
        ContentReferences['referencesByContentEntityId']
    >
    chunkMatches: Array<{
        resultId: string
        contentEntityId: string
        sourceContentEntityId: string
        evidenceScore?: number
        contributionScore?: number
        namedEntityEvidence?: NamedEntitySearchEvidence[]
    }>
    rankingMatchedChunksByResultId?: Record<string, RankingMatchedChunk[]>
    lexicalCoverageEvidenceByResultId?: Record<string, string[]>
    searchRewriteStatus?: SearchRewriteMetadata['status']
    searchRewriteWarning?: SearchRewriteMetadata['warning']
    searchQualityWarning?: SearchQualityWarning
    retrievalDebug: SearchRetrievalDebug
    executedSearchParams: PreparedSearchRequest['searchParams']
    prePaginationCoverageConfig?: SearchPrePaginationCoverageConfig
    rankingOnlyApplied: boolean
    pageMembershipCheckApplied: boolean
}

export function executePreparedSearchEffect(
    prepared: PreparedSearchRequest,
    deps: FunctionHandlerDeps,
    options?: ExecutePreparedSearchOptions,
): Effect.Effect<ExecutedPreparedSearchOutput, unknown> {
    return Effect.gen(function* () {
        const executionStartedAt = Date.now()
        const retrievalBackend = resolveSearchRetrievalBackend(
            prepared.userId,
            getSearchRetrievalConfiguration(),
        )
        const mediaIntent = prepared.searchParams.filters.mediaIntent
        const shouldLoadExtraEntities = options?.includeExtraEntities !== false
        const pageInteractionsStorage =
            getRequestScopedPageInteractionsStorage(deps)
        const hasNamedEntityFilter =
            (prepared.searchParams.filters.namedEntityIds?.length ?? 0) > 0
        const shouldUseDirectHybridSearch =
            !hasNamedEntityFilter && !shouldLoadExtraEntities
        const shouldUseRankingOnlyOutput =
            options?.rankingOnly === true &&
            !shouldLoadExtraEntities &&
            canSearchReturnRankingOnly(prepared, deps)
        const compiledSearchPlan = prepared.searchParams.compiledSearchPlan
        const speculativePrefetch =
            options?.speculativePrefetch ??
            speculativePrefetchByPrepared.get(prepared) ??
            (compiledSearchPlan
                ? speculativePrefetchByPlan.get(compiledSearchPlan)
                : undefined)

        const executeHybridSearchEffect = (
            searchParams: PreparedSearchRequest['searchParams'],
        ): Effect.Effect<SearchExecutionResult, unknown> =>
            Effect.gen(function* () {
                if (shouldUseDirectHybridSearch) {
                    const directResult = yield* Effect.tryPromise({
                        try: () =>
                            executeHybridSearchRpcDirect(
                                {
                                    ...prepared,
                                    searchParams,
                                },
                                deps,
                                {
                                    includeNotes: options?.includeNotes,
                                    rankingOnly: shouldUseRankingOnlyOutput,
                                    rankingCandidateLimit:
                                        options?.rankingCandidateLimit,
                                    onRetrievalTiming:
                                        options?.onRetrievalTiming,
                                    preResolvedScope:
                                        speculativePrefetch?.scope,
                                },
                            ),
                        catch: (error) => error,
                    })

                    return {
                        results: directResult.results,
                        extraEntities: [] as ContentEntity[],
                        referencedEntities: directResult.referencedEntities,
                        referencedTags: directResult.referencedTags,
                        referencesByContentEntityId:
                            directResult.referencesByContentEntityId,
                        chunkMatches: directResult.chunkMatches,
                        rankingMatchedChunksByResultId:
                            directResult.rankingMatchedChunksByResultId,
                        lexicalCoverageEvidenceByResultId:
                            directResult.lexicalCoverageEvidenceByResultId,
                        exactChunkMatchesByResultId:
                            directResult.exactChunkMatchesByResultId,
                        resultScores: directResult.resultScores,
                    }
                }

                const storageSearchParams = {
                    ...searchParams,
                    rewriteClassification:
                        searchParams.searchRewrite?.debug?.decision
                            ?.classification,
                }
                const storageResult = yield* Effect.tryPromise({
                    try: () =>
                        pageInteractionsStorage.hybridSearch(
                            storageSearchParams,
                            {
                                user_id: prepared.userId,
                                projection: prepared.projection,
                                includeExtraEntities: mediaIntent
                                    ? false
                                    : options?.includeExtraEntities,
                                includeNotes: options?.includeNotes,
                            },
                        ),
                    catch: (error) => error,
                })
                return { ...storageResult }
            })

        const executeLexicalSearchEffect = (
            searchParams: PreparedSearchRequest['searchParams'],
        ): Effect.Effect<SearchExecutionResult, unknown> =>
            Effect.gen(function* () {
                if (shouldUseDirectHybridSearch) {
                    const directResult = yield* Effect.tryPromise({
                        try: () =>
                            executeLexicalSearchRpcDirect(
                                {
                                    ...prepared,
                                    searchParams,
                                },
                                deps,
                                {
                                    includeNotes: options?.includeNotes,
                                    rankingOnly: shouldUseRankingOnlyOutput,
                                    rankingCandidateLimit:
                                        options?.rankingCandidateLimit,
                                    onRetrievalTiming:
                                        options?.onRetrievalTiming,
                                    preResolvedScope:
                                        speculativePrefetch?.scope,
                                    pageMembershipCheck:
                                        options?.pageMembershipCheck,
                                },
                            ),
                        catch: (error) => error,
                    })

                    return {
                        results: directResult.results,
                        extraEntities: [] as ContentEntity[],
                        referencedEntities: directResult.referencedEntities,
                        referencedTags: directResult.referencedTags,
                        referencesByContentEntityId:
                            directResult.referencesByContentEntityId,
                        chunkMatches: directResult.chunkMatches,
                        rankingMatchedChunksByResultId:
                            directResult.rankingMatchedChunksByResultId,
                        lexicalCoverageEvidenceByResultId:
                            directResult.lexicalCoverageEvidenceByResultId,
                        exactChunkMatchesByResultId:
                            directResult.exactChunkMatchesByResultId,
                        resultScores: directResult.resultScores,
                        pageMembershipCheckApplied:
                            directResult.pageMembershipCheckApplied,
                    }
                }

                const storageSearchParams = {
                    ...searchParams,
                    rewriteClassification:
                        searchParams.searchRewrite?.debug?.decision
                            ?.classification,
                }
                const storageResult = yield* Effect.tryPromise({
                    try: () =>
                        pageInteractionsStorage.lexicalSearch(
                            storageSearchParams,
                            {
                                user_id: prepared.userId,
                                projection: prepared.projection,
                                includeExtraEntities: mediaIntent
                                    ? false
                                    : options?.includeExtraEntities,
                                includeNotes: options?.includeNotes,
                            },
                        ),
                    catch: (error) => error,
                })
                return {
                    ...storageResult,
                    resultScores: [],
                }
            })

        const embeddingPreparationStartedAt = Date.now()
        const plannedSearchEmbeddingsResult: PlannedSearchEmbeddingsResult =
            prepared.searchMode !== 'lexical' && compiledSearchPlan
                ? yield* Effect.tryPromise({
                      try: () =>
                          generatePlannedSearchEmbeddings({
                              compiledSearchPlan,
                              originalQueryText:
                                  prepared.searchParams.searchRewrite?.debug
                                      ?.originalQuery ??
                                  prepared.searchParams.queryText,
                              strictIntentApplied:
                                  prepared.searchParams.strictIntentApplied,
                              intentConfidence:
                                  prepared.searchParams.intentConfidence,
                              phraseGroups: prepared.searchParams.phraseGroups,
                              forceSemanticAnchorsUpfront:
                                  options?.forceSemanticAnchorsUpfront,
                              speculativeQueryEmbedding:
                                  speculativePrefetch?.queryEmbedding,
                              deps,
                          }),
                      catch: (error) => error,
                  })
                : {
                      query: {
                          requested: false,
                          generated: false,
                      },
                      anchors: {},
                      anchorEligibility: {
                          eligible: false,
                          reason: 'none',
                          candidateCount: 0,
                          mode: getSemanticAnchorEligibilityMode(),
                          version: SEMANTIC_ANCHOR_ELIGIBILITY_VERSION,
                      },
                      qualityDegraded: false,
                      strategy: 'query_only',
                  }
        const plannedSemanticQueryEmbeddingResult =
            plannedSearchEmbeddingsResult.query
        let plannedSemanticAnchorEmbeddingResult =
            plannedSearchEmbeddingsResult.anchors
        let embeddingPreparationMs = Date.now() - embeddingPreparationStartedAt
        const plannedTextSearchParams = compiledSearchPlan
            ? {
                  ...prepared.searchParams,
                  queryEmbedding: undefined,
                  queryText: compiledSearchPlan.lexicalQueryText,
                  queryTextMatchMode:
                      compiledSearchPlan.lexicalQueryTextMatchMode,
                  anchorEmbeddings: undefined,
              }
            : prepared.searchParams
        const plannedSemanticQueryEmbedding =
            plannedSemanticQueryEmbeddingResult.embedding
        const plannedHybridSearchParams =
            compiledSearchPlan && plannedSemanticQueryEmbedding
                ? {
                      ...prepared.searchParams,
                      queryText: compiledSearchPlan.lexicalQueryText,
                      queryTextMatchMode:
                          compiledSearchPlan.lexicalQueryTextMatchMode,
                      queryEmbedding: plannedSemanticQueryEmbedding,
                      anchorEmbeddings:
                          plannedSemanticAnchorEmbeddingResult.anchorEmbeddings,
                      semanticAnchorEmbeddingDebug:
                          plannedSemanticAnchorEmbeddingResult.debug,
                  }
                : undefined

        let hybridSearchResult: SearchExecutionResult
        let retrievalMode: SearchRetrievalDebug['retrievalMode']
        let fallbackReason: SearchRetrievalDebug['fallbackReason'] | undefined
        let executedSearchParams: PreparedSearchRequest['searchParams']
        const retrievalStartedAt = Date.now()
        if (prepared.searchMode === 'lexical') {
            retrievalMode = 'lexical'
            executedSearchParams = plannedTextSearchParams
            hybridSearchResult = yield* executeLexicalSearchEffect(
                plannedTextSearchParams,
            )
        } else if (compiledSearchPlan && !plannedHybridSearchParams) {
            if (prepared.searchParams.namedEntityRetrieval?.entities.length) {
                return yield* Effect.fail(
                    new Error(
                        'Named entity search requires the query embedding, which could not be generated',
                    ),
                )
            }
            retrievalMode = 'lexical'
            fallbackReason = 'semantic_embedding_unavailable'
            executedSearchParams = plannedTextSearchParams
            hybridSearchResult = yield* executeLexicalSearchEffect(
                plannedTextSearchParams,
            )
        } else {
            const hybridSearchParams =
                plannedHybridSearchParams ?? plannedTextSearchParams
            retrievalMode = 'hybrid'
            executedSearchParams = hybridSearchParams
            hybridSearchResult = yield* executeHybridSearchEffect(
                hybridSearchParams,
            ).pipe(
                Effect.catch((error) => {
                    if (
                        retrievalBackend === 'qdrant' ||
                        !hybridSearchParams.queryEmbedding ||
                        hybridSearchParams.namedEntityRetrieval?.entities
                            .length ||
                        !isStatementTimeoutError(error)
                    ) {
                        return Effect.fail(error)
                    }

                    fallbackReason = 'statement_timeout'
                    deps.services.backendSentry.captureException(error, {
                        context:
                            'search:hybrid-statement-timeout-lexical-fallback',
                    })
                    if (compiledSearchPlan) {
                        retrievalMode = 'lexical'
                        executedSearchParams = plannedTextSearchParams
                        return executeLexicalSearchEffect(
                            plannedTextSearchParams,
                        )
                    }
                    const textOnlyHybridSearchParams = {
                        ...hybridSearchParams,
                        queryEmbedding: undefined,
                    }
                    retrievalMode = 'hybrid'
                    executedSearchParams = textOnlyHybridSearchParams
                    return executeHybridSearchEffect(textOnlyHybridSearchParams)
                }),
            )
        }
        const firstPassRetrievalMs = Date.now() - retrievalStartedAt
        let retrievalMs = firstPassRetrievalMs
        let retrievalConfidenceDebug:
            | SemanticAnchorRetrievalConfidenceDebug
            | undefined
        let escalationQualityDegraded = false

        const deferredAnchorInputs =
            plannedSearchEmbeddingsResult.deferredAnchorInputs
        if (
            deferredAnchorInputs &&
            deferredAnchorInputs.length > 0 &&
            retrievalMode === 'hybrid'
        ) {
            const confidenceDecision = resolveSemanticAnchorRetrievalConfidence(
                {
                    resultCount: hybridSearchResult.results.length,
                    resultScores: hybridSearchResult.resultScores ?? [],
                },
            )
            const firstPass = {
                ...confidenceDecision.firstPass,
                ...(shouldIncludeSearchTimingDebug()
                    ? { durationMs: firstPassRetrievalMs }
                    : {}),
            }
            retrievalConfidenceDebug = {
                version: SEMANTIC_ANCHOR_RETRIEVAL_CONFIDENCE_VERSION,
                maximumWeakTopWeightedAnchorEvidence:
                    SEMANTIC_ANCHOR_MAX_WEAK_TOP_WEIGHTED_EVIDENCE,
                decisionReason: confidenceDecision.decisionReason,
                outcome: 'not_escalated',
                firstPass,
            }

            if (confidenceDecision.shouldEscalate) {
                const escalatedAnchors = yield* Effect.tryPromise({
                    try: () =>
                        generateDeferredSemanticAnchorEmbeddings({
                            inputs: deferredAnchorInputs,
                            deps,
                        }),
                    catch: (error) => error,
                })
                plannedSemanticAnchorEmbeddingResult = escalatedAnchors.result
                const escalationEmbeddingMs =
                    escalatedAnchors.result.debug?.durationMs
                embeddingPreparationMs += escalationEmbeddingMs ?? 0
                escalationQualityDegraded = escalatedAnchors.qualityDegraded
                retrievalConfidenceDebug.outcome =
                    escalatedAnchors.qualityDegraded
                        ? 'anchor_generation_failed'
                        : 'escalated'
                retrievalConfidenceDebug.escalation =
                    shouldIncludeSearchTimingDebug() &&
                    escalationEmbeddingMs != null
                        ? { embeddingDurationMs: escalationEmbeddingMs }
                        : {}

                if (
                    escalatedAnchors.result.anchorEmbeddings &&
                    escalatedAnchors.result.anchorEmbeddings.length > 0
                ) {
                    const escalatedSearchParams = {
                        ...executedSearchParams,
                        anchorEmbeddings:
                            escalatedAnchors.result.anchorEmbeddings,
                        semanticAnchorEmbeddingDebug:
                            escalatedAnchors.result.debug,
                    }
                    const escalationRetrievalStartedAt = Date.now()
                    const escalatedSearchResult =
                        yield* executeHybridSearchEffect(
                            escalatedSearchParams,
                        ).pipe(
                            Effect.catch((error) => {
                                escalationQualityDegraded = true
                                if (retrievalConfidenceDebug) {
                                    retrievalConfidenceDebug.outcome =
                                        'anchor_retrieval_failed'
                                }
                                deps.services.logger.warn(
                                    'Failed escalated semantic anchor retrieval; preserving query-only results',
                                    { error },
                                )
                                deps.services.backendSentry.captureException(
                                    error,
                                    {
                                        context:
                                            'search:semantic-anchor-retrieval-confidence-search-fallback',
                                    },
                                )
                                return Effect.succeed(null)
                            }),
                        )
                    if (escalatedSearchResult) {
                        hybridSearchResult = escalatedSearchResult
                        executedSearchParams = escalatedSearchParams
                    }
                    const escalationRetrievalMs =
                        Date.now() - escalationRetrievalStartedAt
                    retrievalMs += escalationRetrievalMs
                    if (shouldIncludeSearchTimingDebug()) {
                        retrievalConfidenceDebug.escalation.retrievalDurationMs =
                            escalationRetrievalMs
                    }
                }
            }
        }
        options?.onExecutionTimings?.({
            embeddingMs: embeddingPreparationMs,
            retrievalMs,
        })

        const {
            results: initialResults,
            extraEntities,
            chunkMatches,
            rankingMatchedChunksByResultId,
            lexicalCoverageEvidenceByResultId:
                retrievedLexicalCoverageEvidenceByResultId,
            exactChunkMatchesByResultId = {},
        } = hybridSearchResult
        const lexicalCoverageEvidenceByResultId =
            retrievedLexicalCoverageEvidenceByResultId ??
            buildRankingCoverageEvidenceByResultId(exactChunkMatchesByResultId)
        const includeTimingDebug = shouldIncludeSearchTimingDebug()
        const semanticAnchorEmbeddingDebug =
            executedSearchParams.semanticAnchorEmbeddingDebug ??
            plannedSemanticAnchorEmbeddingResult.debug
        const embeddingStrategy =
            retrievalConfidenceDebug?.outcome === 'escalated'
                ? ('retrieval_first_escalation' as const)
                : plannedSearchEmbeddingsResult.strategy
        const prePaginationCoverageConfig =
            shouldUseRankingOnlyOutput ||
            executedSearchParams.enableExperimentalCoverageRanking !== true
                ? undefined
                : getSearchPrePaginationCoverageConfig({
                      query: executedSearchParams.queryText,
                      matchMode:
                          executedSearchParams.queryTextMatchMode ?? 'OR',
                      sortBy: executedSearchParams.filters.sortBy,
                      anchorGroups: executedSearchParams.anchorGroups,
                      peopleSearchTerms: executedSearchParams.peopleSearchTerms,
                      rewriteClassification:
                          executedSearchParams.searchRewrite?.debug?.decision
                              ?.classification,
                  })

        const retrievalDebug: SearchRetrievalDebug = {
            backend: retrievalBackend,
            namedEntityResolution: prepared.searchParams.namedEntityResolution,
            plannedSearch: compiledSearchPlan != null,
            retrievalMode,
            usedDirectRpc: shouldUseDirectHybridSearch,
            fallbackReason,
            compiledSearchPlan,
            semanticEmbedding: {
                requested: plannedSemanticQueryEmbeddingResult.requested,
                generated: plannedSemanticQueryEmbeddingResult.generated,
                ...(includeTimingDebug
                    ? {
                          durationMs:
                              plannedSemanticQueryEmbeddingResult.durationMs,
                      }
                    : {}),
                failureReason:
                    plannedSemanticQueryEmbeddingResult.failureReason,
            },
            semanticAnchorEligibility:
                plannedSearchEmbeddingsResult.anchorEligibility,
            ...(retrievalConfidenceDebug
                ? {
                      semanticAnchorRetrievalConfidence:
                          retrievalConfidenceDebug,
                  }
                : {}),
            ...(semanticAnchorEmbeddingDebug
                ? {
                      semanticAnchorEmbeddings: {
                          requested: semanticAnchorEmbeddingDebug.requested,
                          generated: semanticAnchorEmbeddingDebug.generated,
                          count: semanticAnchorEmbeddingDebug.count,
                          texts: semanticAnchorEmbeddingDebug.texts,
                          ...(includeTimingDebug
                              ? {
                                    durationMs:
                                        semanticAnchorEmbeddingDebug.durationMs,
                                }
                              : {}),
                          failureReason:
                              semanticAnchorEmbeddingDebug.failureReason,
                      },
                  }
                : {}),
            searchRewrite: prepared.searchParams.searchRewrite?.debug,
            ...(includeTimingDebug
                ? {
                      timings: {
                          ...prepared.preparationTimings,
                          embeddingStrategy,
                          embeddingPreparationMs,
                          retrievalMs,
                      },
                  }
                : {}),
            executedQuery: {
                text: executedSearchParams.queryText,
                matchMode: executedSearchParams.queryTextMatchMode ?? 'OR',
                hasQueryEmbedding: executedSearchParams.queryEmbedding != null,
                strictIntentApplied:
                    executedSearchParams.strictIntentApplied === true,
            },
            resultScores: hybridSearchResult.resultScores ?? [],
        }

        const resultHydrationStartedAt = Date.now()
        const filteredResults = applySearchMediaIntentFilters(
            initialResults,
            mediaIntent,
        )

        const resolvedExtraEntities =
            mediaIntent && shouldLoadExtraEntities
                ? (yield* Effect.tryPromise({
                      try: () =>
                          pageInteractionsStorage.loadSearchExtraEntities(
                              {
                                  results: filteredResults,
                                  user_id: prepared.userId,
                              },
                              {
                                  projection: prepared.projection,
                              },
                          ),
                      catch: (error) => error,
                  })).extraEntities
                : extraEntities

        const referencedEntities = hybridSearchResult.referencedEntities.filter(
            (entity) =>
                filteredResults.some((result) => result.id === entity.id) ===
                false,
        )
        const entitiesWithUrls = addContentEntityUrls(
            [
                ...filteredResults,
                ...resolvedExtraEntities,
                ...referencedEntities,
            ].map((entity) =>
                normalizeTiktokEntityMedia(normalizeTwitterEntityMedia(entity)),
            ),
            deps.services.runtimeConfig,
            {
                userId: prepared.userId,
                getPublicImageUrl,
            },
        )

        const shouldIncludeTranscriptPayload =
            typeof prepared.searchParams.queryText === 'string' &&
            prepared.searchParams.queryText.trim().length > 0

        const hydratedResultsBase = shouldIncludeTranscriptPayload
            ? entitiesWithUrls.slice(0, filteredResults.length)
            : stripTranscriptPayloadsFromResults(
                  entitiesWithUrls.slice(0, filteredResults.length),
              )
        const hydratedResults = hydratedResultsBase.map(
            (result): SearchResultEntity => {
                const existingSearchResult = result as SearchResultEntity

                return {
                    ...result,
                    searchChunkMatches:
                        exactChunkMatchesByResultId[result.id] ??
                        existingSearchResult.searchChunkMatches,
                }
            },
        )

        const embeddingFailure =
            plannedSearchEmbeddingsResult.query.failureReason
        const supportsEmbeddings =
            prepared.searchMode !== 'lexical'
                ? yield* deps.services.openRouter.supportsEmbeddingsEffect
                      ? deps.services.openRouter.supportsEmbeddingsEffect()
                      : Effect.tryPromise({
                            try: () =>
                                deps.services.openRouter.supportsEmbeddings(),
                            catch: (error) => error,
                        })
                : true
        const searchQualityWarning: SearchQualityWarning | undefined =
            (prepared.searchMode !== 'lexical' && !supportsEmbeddings) ||
            embeddingFailure === 'missing_openrouter_config'
                ? 'openrouter_key_missing'
                : embeddingFailure === 'memex_credits_exhausted'
                  ? 'memex_credits_exhausted'
                  : prepared.searchParams.searchRewrite?.warning ===
                          'search_rewrite_failed' ||
                      plannedSearchEmbeddingsResult.qualityDegraded ||
                      escalationQualityDegraded ||
                      fallbackReason === 'statement_timeout'
                    ? 'search_quality_degraded'
                    : undefined

        if (retrievalDebug.timings) {
            retrievalDebug.timings.resultHydrationMs =
                Date.now() - resultHydrationStartedAt
            retrievalDebug.timings.executionMs = Date.now() - executionStartedAt
        }

        return {
            results: hydratedResults,
            extraEntities: entitiesWithUrls.slice(
                filteredResults.length,
                filteredResults.length + resolvedExtraEntities.length,
            ),
            referencedEntities: entitiesWithUrls.slice(
                filteredResults.length + resolvedExtraEntities.length,
            ),
            referencedTags: hybridSearchResult.referencedTags,
            referencesByContentEntityId:
                hybridSearchResult.referencesByContentEntityId,
            chunkMatches,
            rankingMatchedChunksByResultId,
            lexicalCoverageEvidenceByResultId,
            searchRewriteStatus: prepared.searchParams.searchRewrite?.status,
            searchRewriteWarning: prepared.searchParams.searchRewrite?.warning,
            searchQualityWarning,
            retrievalDebug,
            executedSearchParams,
            prePaginationCoverageConfig,
            rankingOnlyApplied: shouldUseRankingOnlyOutput,
            pageMembershipCheckApplied:
                hybridSearchResult.pageMembershipCheckApplied === true,
        }
    })
}

export function executePreparedSearch(
    prepared: PreparedSearchRequest,
    deps: FunctionHandlerDeps,
    options?: ExecutePreparedSearchOptions,
): Promise<ExecutedPreparedSearchOutput> {
    return runBoundaryEffect(
        executePreparedSearchEffect(prepared, deps, options),
        { signal: deps.request?.signal },
    )
}

type PreparedSearchExecutionOptions = {
    includeExtraEntities?: boolean
    includeNotes?: SearchIncludeNotesOption
    rankingOnly?: boolean
    /**
     * Ranks from one candidate pool of this size per channel, instead of a
     * pool sized by the result limit that widens until the limit is met.
     */
    rankingCandidateLimit?: number
    onRetrievalTiming?: (timing: SearchRetrievalTiming) => void
    onExecutionTimings?: SearchExecutionTimingsCallback
}

export async function prepareAndExecuteSearchWithRewriteGate(params: {
    input: SearchContentInput
    deps: FunctionHandlerDeps
    namedEntityIndexingEnabled?: boolean
    executionOptions?: PreparedSearchExecutionOptions
    onPreparationTimings?: SearchPreparationTimingsCallback
    /**
     * Can replace the search and its options once its preparation is final,
     * that is when no rewrite can follow the search.
     */
    resolveFinalSearch?: (prepared: PreparedSearchRequest) => Promise<
        | {
              prepared: PreparedSearchRequest
              executionOptions: PreparedSearchExecutionOptions
          }
        | undefined
    >
}): Promise<{
    prepared: PreparedSearchRequest
    executedSearch: Awaited<ReturnType<typeof executePreparedSearch>>
}> {
    const firstPassStartedAt = Date.now()
    const firstPassPrefetchSlot: SpeculativeSearchPrefetchSlot = {}
    let prepared = await prepareSearchRequest(params.input, params.deps, {
        deferUncertainRewrite: true,
        namedEntityIndexingEnabled: params.namedEntityIndexingEnabled,
        speculativePrefetchSlot: firstPassPrefetchSlot,
        onPreparationTimings: params.onPreparationTimings,
    })
    const rewriteDecision = prepared.searchParams.searchRewrite?.debug?.decision
    const finalSearch =
        rewriteDecision?.retrievalFirst !== true
            ? await params.resolveFinalSearch?.(prepared)
            : undefined
    if (finalSearch) {
        prepared = finalSearch.prepared
    }
    const firstPassExecutionOptions =
        finalSearch?.executionOptions ?? params.executionOptions
    let executedSearch = await executePreparedSearch(prepared, params.deps, {
        ...firstPassExecutionOptions,
        speculativePrefetch: firstPassPrefetchSlot.prefetch,
    })
    if (rewriteDecision?.retrievalFirst !== true) {
        return { prepared, executedSearch }
    }
    const firstPassMs = Date.now() - firstPassStartedAt
    if (executedSearch.retrievalDebug.timings) {
        executedSearch.retrievalDebug.timings.rewriteGateFirstPassMs =
            firstPassMs
    }

    const confidenceDecision = resolveSearchRewriteRetrievalConfidence({
        query:
            prepared.searchParams.searchRewrite?.debug?.originalQuery ??
            params.input.query ??
            '',
        resultCount: executedSearch.results.length,
        resultScores: executedSearch.retrievalDebug.resultScores,
        allowCrossChannelAgreement: rewriteDecision.reason === 'unknown',
        topRankingCoveredTerms: (() => {
            const coveredTerms = (
                executedSearch.results[0] as unknown as Record<string, unknown>
            )?.rankingCoveredTerms
            return Array.isArray(coveredTerms)
                ? coveredTerms.filter(
                      (term): term is string => typeof term === 'string',
                  )
                : undefined
        })(),
    })
    const retrievalConfidenceDebug: NonNullable<
        SearchRetrievalDebug['uncertainRewriteRetrievalConfidence']
    > = {
        version: SEARCH_REWRITE_RETRIEVAL_CONFIDENCE_VERSION,
        minimumStrongTermCoverage: SEARCH_REWRITE_MIN_STRONG_TERM_COVERAGE,
        minimumStrongNormalizedFtsScore:
            SEARCH_REWRITE_MIN_STRONG_NORMALIZED_FTS_SCORE,
        minimumStrongNormalizedVectorScore:
            SEARCH_REWRITE_MIN_STRONG_NORMALIZED_VECTOR_SCORE,
        minimumCrossChannelFtsScore: SEARCH_REWRITE_MIN_CROSS_CHANNEL_FTS_SCORE,
        minimumCrossChannelVectorScore:
            SEARCH_REWRITE_MIN_CROSS_CHANNEL_VECTOR_SCORE,
        decisionReason: confidenceDecision.decisionReason,
        outcome: confidenceDecision.shouldRewrite
            ? 'escalated'
            : 'not_escalated',
        firstPass: confidenceDecision.firstPass,
    }
    executedSearch.retrievalDebug.uncertainRewriteRetrievalConfidence =
        retrievalConfidenceDebug

    if (!confidenceDecision.shouldRewrite) {
        return { prepared, executedSearch }
    }

    const escalationPreparationStartedAt = Date.now()
    const escalationPrefetchSlot: SpeculativeSearchPrefetchSlot = {}
    const rewrittenPrepared = await prepareSearchRequest(
        params.input,
        params.deps,
        {
            namedEntityIndexingEnabled: params.namedEntityIndexingEnabled,
            speculativePrefetchSlot: escalationPrefetchSlot,
            existingQueryEmbedding:
                firstPassPrefetchSlot.prefetch?.queryEmbedding,
            existingScope: firstPassPrefetchSlot.prefetch?.scope,
            onPreparationTimings: params.onPreparationTimings,
        },
    )
    const escalationPreparationMs = Date.now() - escalationPreparationStartedAt
    if (
        rewrittenPrepared.searchParams.compiledSearchPlan?.plannerApplied !==
        true
    ) {
        retrievalConfidenceDebug.outcome = 'rewrite_failed'
        prepared.searchParams.searchRewrite =
            rewrittenPrepared.searchParams.searchRewrite
        executedSearch.searchRewriteStatus =
            rewrittenPrepared.searchParams.searchRewrite?.status
        executedSearch.searchRewriteWarning =
            rewrittenPrepared.searchParams.searchRewrite?.warning
        executedSearch.retrievalDebug.searchRewrite =
            rewrittenPrepared.searchParams.searchRewrite?.debug
        if (executedSearch.searchRewriteWarning === 'search_rewrite_failed') {
            executedSearch.searchQualityWarning ??= 'search_quality_degraded'
        }
        if (executedSearch.retrievalDebug.timings) {
            executedSearch.retrievalDebug.timings.rewriteGateEscalationPreparationMs =
                escalationPreparationMs
        }
        return { prepared, executedSearch }
    }

    prepared = rewrittenPrepared
    const escalationExecutionStartedAt = Date.now()
    const broadenedSearch = await executePreparedSearch(prepared, params.deps, {
        ...params.executionOptions,
        forceSemanticAnchorsUpfront: true,
        speculativePrefetch: escalationPrefetchSlot.prefetch,
    })
    const merged = mergeDeepSearchCandidates(
        executedSearch,
        broadenedSearch,
        executedSearch.results.length + broadenedSearch.results.length,
    )
    executedSearch = {
        ...broadenedSearch,
        ...merged,
        retrievalDebug: {
            ...broadenedSearch.retrievalDebug,
            resultScores: merged.resultScores,
        },
    }
    executedSearch.retrievalDebug.uncertainRewriteRetrievalConfidence =
        retrievalConfidenceDebug
    if (executedSearch.retrievalDebug.timings) {
        executedSearch.retrievalDebug.timings.rewriteGateFirstPassMs =
            firstPassMs
        executedSearch.retrievalDebug.timings.rewriteGateEscalationPreparationMs =
            escalationPreparationMs
        executedSearch.retrievalDebug.timings.rewriteGateEscalationExecutionMs =
            Date.now() - escalationExecutionStartedAt
    }

    return { prepared, executedSearch }
}

const getContentEntityValue = (entity: ContentEntity, key: string): unknown =>
    (entity as unknown as Record<string, unknown>)[key]

async function summarizeEntityForRerank(entity: ContentEntity): Promise<{
    id: string
    type: string
    searchableText: string
}> {
    const normalizedEntity = normalizeWebContentEntities([entity])[0] ?? entity
    const searchableText = await extractContentText(
        normalizedEntity.type,
        normalizedEntity as unknown as Record<string, unknown>,
        'rerank',
    )

    return {
        id: normalizedEntity.id,
        type: normalizedEntity.type,
        searchableText: searchableText.slice(
            0,
            RERANK_CANDIDATE_TEXT_CHAR_LIMIT,
        ),
    }
}

function getStringEntityValue(
    entity: ContentEntity,
    keys: string[],
): string | undefined {
    for (const key of keys) {
        const value = getContentEntityValue(entity, key)
        if (typeof value === 'string' && value.trim().length > 0) {
            return value.trim()
        }
    }

    return undefined
}

function getTitleLightText(entity: ContentEntity): string {
    const title = getStringEntityValue(entity, [
        'title',
        'name',
        'pageTitle',
        'source_title',
        'sourceTitle',
        'threadTitle',
        'channel_title',
        'display_name',
    ])

    if (title) {
        return title
    }

    return entity.type === 'twitter'
        ? (getStringEntityValue(entity, ['text']) ?? '')
        : ''
}

function getLexicalCoverageEntityTerms(text: string): Set<string> {
    return new Set(
        (normalizeTitleLightText(text).match(/[a-z0-9]+/g) ?? []).map(
            normalizeLexicalCoverageToken,
        ),
    )
}

function getCoveredLexicalTerms(
    queryTerms: string[],
    entityTerms: Set<string>,
): string[] {
    const entityTermList = [...entityTerms]
    return queryTerms.filter(
        (term) =>
            entityTerms.has(term) ||
            (term.length >= 4 &&
                entityTermList.some((entityTerm) => entityTerm.endsWith(term))),
    )
}

function buildRankingCoverageEvidenceByResultId(
    exactChunkMatchesByResultId: SearchChunkMatchContextsByResultId,
): Record<string, string[]> {
    const evidenceByResultId: Record<string, string[]> = {}

    for (const [resultId, matchContexts] of Object.entries(
        exactChunkMatchesByResultId,
    )) {
        const evidence = (matchContexts ?? [])
            .flatMap((matchContext) => matchContext.chunks)
            .map((chunk) => chunk.text.trim())
            .filter((text) => text.length > 0)

        evidenceByResultId[resultId] = evidence
    }

    return evidenceByResultId
}

async function applyLexicalTermCoverageBoostWithDiagnostic(params: {
    query: string | undefined
    results: ContentEntity[]
    coverageEvidenceByResultId?: Record<string, string[]>
    resultScores?: SearchRetrievalDebugResultScore[]
}): Promise<{
    results: ContentEntity[]
    diagnostic: NonNullable<SearchRetrievalDebug['lexicalTermCoverageBoost']>
}> {
    const queryTerms = getLexicalCoverageTerms(params.query)
    if (
        params.results.length <= 1 ||
        queryTerms.length < LEXICAL_COVERAGE_MIN_QUERY_TERMS
    ) {
        return {
            results: params.results,
            diagnostic: {
                queryTerms,
                applied: false,
                results: [],
            },
        }
    }

    const scoredResults = await Promise.all(
        params.results.map(async (entity, index) => {
            const rankingCoveredTerms = getContentEntityValue(
                entity,
                'rankingCoveredTerms',
            )
            const coverageEvidence =
                params.coverageEvidenceByResultId?.[entity.id]
            const titleTerms = getLexicalCoverageEntityTerms(
                getTitleLightText(entity),
            )
            let coveredTerms: string[]
            let coverage: number
            let documentCoverage: number | undefined
            let matchedEvidenceCoverage: number | undefined

            // A ranking-only result carries the query words that any of its
            // keyword-matched chunks contains, per Qdrant's search per word.
            if (Array.isArray(rankingCoveredTerms)) {
                const entityTerms = new Set([
                    ...rankingCoveredTerms.filter(
                        (term): term is string => typeof term === 'string',
                    ),
                    ...titleTerms,
                ])
                coveredTerms = getCoveredLexicalTerms(queryTerms, entityTerms)
                coverage = coveredTerms.length / queryTerms.length
            } else {
                const normalizedEntity =
                    normalizeWebContentEntities([entity])[0] ?? entity
                const searchableText = await extractContentText(
                    normalizedEntity.type,
                    normalizedEntity as unknown as Record<string, unknown>,
                    'embed',
                )
                const documentTerms = new Set([
                    ...getLexicalCoverageEntityTerms(searchableText),
                    ...titleTerms,
                ])
                coveredTerms = getCoveredLexicalTerms(queryTerms, documentTerms)
                documentCoverage = coveredTerms.length / queryTerms.length

                if (coverageEvidence !== undefined) {
                    const matchedEvidenceTerms = new Set([
                        ...coverageEvidence.flatMap((evidence) => [
                            ...getLexicalCoverageEntityTerms(evidence),
                        ]),
                        ...titleTerms,
                    ])
                    const matchedEvidenceCoveredTerms = getCoveredLexicalTerms(
                        queryTerms,
                        matchedEvidenceTerms,
                    )
                    matchedEvidenceCoverage =
                        matchedEvidenceCoveredTerms.length / queryTerms.length
                    coverage = (documentCoverage + matchedEvidenceCoverage) / 2
                } else {
                    coverage = documentCoverage
                }
            }
            const originalRankScore = 1 / (LEXICAL_COVERAGE_RRF_K + index + 1)

            return {
                entity,
                index,
                coveredTerms,
                coverage,
                documentCoverage,
                matchedEvidenceCoverage,
                adjustedRankScore:
                    originalRankScore *
                    (1 + LEXICAL_COVERAGE_WEIGHT * coverage ** 2),
            }
        }),
    )

    const sortedResults = scoredResults.sort(
        (left, right) =>
            right.adjustedRankScore - left.adjustedRankScore ||
            left.index - right.index,
    )
    const originalTopResult = params.results[0]
    const originalTopScore = params.resultScores?.find(
        (score) => score.resultId === originalTopResult.id,
    )
    const preserveOriginalTopResult =
        (originalTopScore?.ftsScore ?? 0) > 0 &&
        (originalTopScore?.vectorScore ?? 0) > 0 &&
        (originalTopScore?.ranking?.exactPhraseWeight ?? 0) > 0 &&
        (originalTopScore?.ranking?.searchableUnitCount ?? Infinity) <=
            LEXICAL_COVERAGE_PRESERVE_MAX_SEARCHABLE_UNITS
    if (preserveOriginalTopResult) {
        const sortedTopIndex = sortedResults.findIndex(
            ({ entity }) => entity.id === originalTopResult.id,
        )
        if (sortedTopIndex > 0) {
            const [topResult] = sortedResults.splice(sortedTopIndex, 1)
            sortedResults.unshift(topResult)
        }
    }
    const afterRankByResultId = new Map(
        sortedResults.map(({ entity }, index) => [entity.id, index + 1]),
    )

    return {
        results: sortedResults.map(({ entity }) => entity),
        diagnostic: {
            source: 'post_retrieval',
            queryTerms,
            applied: true,
            ...(preserveOriginalTopResult
                ? { preservedTopResultId: originalTopResult.id }
                : {}),
            results: scoredResults
                .filter(({ entity, index }) => {
                    const afterRank =
                        afterRankByResultId.get(entity.id) ?? index + 1
                    return (
                        index < LEXICAL_COVERAGE_DIAGNOSTIC_RANK_LIMIT ||
                        afterRank <= LEXICAL_COVERAGE_DIAGNOSTIC_RANK_LIMIT
                    )
                })
                .map(
                    ({
                        entity,
                        index,
                        coveredTerms,
                        coverage,
                        documentCoverage,
                        matchedEvidenceCoverage,
                        adjustedRankScore,
                    }) => ({
                        resultId: entity.id,
                        beforeRank: index + 1,
                        afterRank:
                            afterRankByResultId.get(entity.id) ?? index + 1,
                        coveredTerms,
                        coverage,
                        ...(documentCoverage !== undefined
                            ? { documentCoverage }
                            : {}),
                        ...(matchedEvidenceCoverage !== undefined
                            ? { matchedEvidenceCoverage }
                            : {}),
                        adjustedRankScore,
                    }),
                ),
        },
    }
}

export async function applyLexicalTermCoverageBoost(params: {
    query: string | undefined
    results: ContentEntity[]
    coverageEvidenceByResultId?: Record<string, string[]>
    resultScores?: SearchRetrievalDebugResultScore[]
}): Promise<ContentEntity[]> {
    return (await applyLexicalTermCoverageBoostWithDiagnostic(params)).results
}

export function shouldApplyLexicalTermCoverageBoost(params: {
    matchMode: SearchQueryTextMatchMode
    sortBy: string | undefined
    rewriteClassification: SearchRewriteClassification | undefined
}): boolean {
    return params.matchMode === 'OR' && params.sortBy == null
}

export function applyAnnotationSiblingSpecificityBoost(params: {
    query: string | undefined
    results: ContentEntity[]
    resultScores: SearchRetrievalDebugResultScore[]
}): {
    results: ContentEntity[]
    diagnostic: NonNullable<
        SearchRetrievalDebug['annotationSiblingSpecificityBoost']
    >
} {
    if (!isAnnotationMemoryStyleSearchQuery(params.query)) {
        return {
            results: params.results,
            diagnostic: {
                applied: false,
                groups: [],
            },
        }
    }

    const scoreByResultId = new Map(
        params.resultScores.map((score) => [score.resultId, score]),
    )
    const candidates = params.results.flatMap((entity, index) => {
        if (entity.type !== 'annotation') {
            return []
        }

        const parentContentIdsValue = getContentEntityValue(
            entity,
            'parentContentIds',
        )
        const parentContentIds = Array.isArray(parentContentIdsValue)
            ? parentContentIdsValue.filter(
                  (value): value is string => typeof value === 'string',
              )
            : []
        const ranking = scoreByResultId.get(entity.id)?.ranking
        if (parentContentIds.length === 0 || !ranking?.hasAnchorEvidence) {
            return []
        }

        return [
            {
                entity,
                index,
                parentContentIds,
                specificity:
                    0.9 * ranking.normalizedVectorScore +
                    0.1 * ranking.normalizedFtsScore,
                weightedAnchorEvidence: ranking.weightedAnchorEvidence,
            },
        ]
    })

    if (candidates.length <= 1) {
        return {
            results: params.results,
            diagnostic: {
                applied: false,
                groups: [],
            },
        }
    }

    const roots = candidates.map((_, index) => index)
    const findRoot = (index: number): number => {
        let root = index
        while (roots[root] !== root) {
            root = roots[root]
        }
        while (roots[index] !== index) {
            const parent = roots[index]
            roots[index] = root
            index = parent
        }
        return root
    }
    const union = (left: number, right: number): void => {
        const leftRoot = findRoot(left)
        const rightRoot = findRoot(right)
        if (leftRoot !== rightRoot) {
            roots[rightRoot] = leftRoot
        }
    }
    const firstCandidateByParentId = new Map<string, number>()

    candidates.forEach((candidate, candidateIndex) => {
        for (const parentContentId of candidate.parentContentIds) {
            const existingIndex = firstCandidateByParentId.get(parentContentId)
            if (existingIndex == null) {
                firstCandidateByParentId.set(parentContentId, candidateIndex)
            } else {
                union(existingIndex, candidateIndex)
            }
        }
    })

    const candidatesByRoot = new Map<
        number,
        Array<(typeof candidates)[number]>
    >()
    candidates.forEach((candidate, candidateIndex) => {
        const root = findRoot(candidateIndex)
        const group = candidatesByRoot.get(root) ?? []
        group.push(candidate)
        candidatesByRoot.set(root, group)
    })

    const results = [...params.results]
    const groups: NonNullable<
        SearchRetrievalDebug['annotationSiblingSpecificityBoost']
    >['groups'] = []

    for (const candidatesInGroup of candidatesByRoot.values()) {
        if (candidatesInGroup.length <= 1) {
            continue
        }

        const positions = candidatesInGroup
            .map((candidate) => candidate.index)
            .sort((left, right) => left - right)
        const sortedCandidates = [...candidatesInGroup].sort(
            (left, right) =>
                right.specificity - left.specificity ||
                right.weightedAnchorEvidence - left.weightedAnchorEvidence ||
                left.index - right.index,
        )
        const beforeResultIds = positions.map(
            (position) => results[position].id,
        )
        positions.forEach((position, index) => {
            results[position] = sortedCandidates[index].entity
        })
        const afterResultIds = positions.map((position) => results[position].id)

        if (
            beforeResultIds.some(
                (resultId, index) => resultId !== afterResultIds[index],
            )
        ) {
            groups.push({
                parentContentIds: [
                    ...new Set(
                        candidatesInGroup.flatMap(
                            (candidate) => candidate.parentContentIds,
                        ),
                    ),
                ].sort(),
                beforeResultIds,
                afterResultIds,
            })
        }
    }

    return {
        results,
        diagnostic: {
            applied: groups.length > 0,
            groups,
        },
    }
}

function isMatchedRerankChunk(
    chunk: SearchChunkMatchContext['chunks'][number],
    context: SearchChunkMatchContext,
): boolean {
    const metadata =
        chunk.metadata && typeof chunk.metadata === 'object'
            ? (chunk.metadata as Record<string, unknown>)
            : {}

    return (
        chunk.id === context.matchedSourceContentId ||
        metadata.anchor_selector_content_id === context.matchedSourceContentId
    )
}

async function summarizeEntityForChunkAwareRerank(
    entity: ContentEntity,
    chunkContextsByResultId?: SearchChunkMatchContextsByResultId,
): Promise<SearchRerankCandidateSummary> {
    const normalizedEntity = normalizeWebContentEntities([entity])[0] ?? entity
    const entitySearchableText = (
        await summarizeEntityForRerank(normalizedEntity)
    ).searchableText
    const evidence = (chunkContextsByResultId?.[normalizedEntity.id] ?? [])
        .slice(0, RERANK_EVIDENCE_LIMIT)
        .map(
            (context): SearchRerankEvidenceSummary => ({
                matchedSourceContentId: context.matchedSourceContentId,
                evidenceScore: context.evidenceScore,
                contributionScore: context.contributionScore,
                namedEntityEvidence: context.namedEntityEvidence,
                chunks: context.chunks.map((chunk) => ({
                    role: isMatchedRerankChunk(chunk, context)
                        ? 'matched'
                        : 'context',
                    index: chunk.index,
                    type: chunk.type,
                    text: chunk.text.slice(0, RERANK_CHUNK_TEXT_CHAR_LIMIT),
                })),
            }),
        )

    return {
        id: normalizedEntity.id,
        type: normalizedEntity.type,
        title: getStringEntityValue(normalizedEntity, [
            'title',
            'name',
            'description',
        ]),
        url: getStringEntityValue(normalizedEntity, [
            'url',
            'normalized_url',
            'external_url',
        ]),
        evidence,
        ...(entitySearchableText.length > 0
            ? evidence.length > 0
                ? { entitySearchableText }
                : { fallbackSearchableText: entitySearchableText }
            : {}),
    }
}

function summarizeLightweightEntityForRerank(
    entity: ContentEntity,
    matchedTexts: string[] | undefined,
): SearchRerankCandidateSummary {
    const normalizedEntity = normalizeWebContentEntities([entity])[0] ?? entity
    const matchedText = matchedTexts?.find((text) => text.trim().length > 0)

    return {
        id: normalizedEntity.id,
        type: normalizedEntity.type,
        title: getStringEntityValue(normalizedEntity, [
            'title',
            'name',
            'description',
        ]),
        evidence: matchedText
            ? [
                  {
                      matchedSourceContentId: normalizedEntity.id,
                      chunks: [
                          {
                              role: 'matched',
                              index: 0,
                              type: 'search',
                              text: matchedText.slice(
                                  0,
                                  RERANK_CHUNK_TEXT_CHAR_LIMIT,
                              ),
                          },
                      ],
                  },
              ]
            : [],
    }
}

function applyRerankOrder(
    results: ContentEntity[],
    rankedIds: string[],
    appendMissingResults = true,
): ContentEntity[] {
    const resultById = new Map(results.map((result) => [result.id, result]))
    const seen = new Set<string>()
    const reordered: ContentEntity[] = []

    for (const id of rankedIds) {
        if (seen.has(id)) {
            continue
        }
        const entity = resultById.get(id)
        if (!entity) {
            continue
        }
        reordered.push(entity)
        seen.add(id)
    }

    if (appendMissingResults) {
        for (const entity of results) {
            if (seen.has(entity.id)) {
                continue
            }
            reordered.push(entity)
        }
    }

    return reordered
}

async function rerankSearchResultsWithLLMOutcome(
    deps: SearchRerankDeps,
    params: {
        query: string
        candidates: ContentEntity[]
        rerankProfile?: SearchRerankProfile
        chunkMatchContextsByResultId?: SearchChunkMatchContextsByResultId
        rerankModelSelection?: SearchRerankModelSelection
    },
): Promise<
    | {
          status: 'applied'
          results: ContentEntity[]
          rerankModelSelection: SearchRerankModelSelection
      }
    | {
          status: 'invalid_response'
          results: ContentEntity[]
          rerankModelSelection: SearchRerankModelSelection
      }
> {
    const candidateSummaries = await Promise.all(
        params.candidates.map((entity) =>
            summarizeEntityForChunkAwareRerank(
                entity,
                params.chunkMatchContextsByResultId,
            ),
        ),
    )
    const outcome = await deps.searchWorkflow.rerankCandidates({
        request: deps.request,
        userId: deps.userId,
        query: params.query,
        candidates: candidateSummaries,
        rerankProfile: params.rerankProfile,
        rerankModelSelection: params.rerankModelSelection,
        maxRankedIds: candidateSummaries.length,
    })

    return {
        status: outcome.status,
        results: applyRerankOrder(params.candidates, outcome.rankedIds, false),
        rerankModelSelection: outcome.rerankModelSelection,
    }
}

export async function rerankSearchResultsWithLLM(
    deps: SearchRerankDeps,
    params: {
        query: string
        candidates: ContentEntity[]
        rerankProfile?: SearchRerankProfile
        chunkMatchContextsByResultId?: SearchChunkMatchContextsByResultId
        rerankModelSelection?: SearchRerankModelSelection
    },
): Promise<ContentEntity[]> {
    return (await rerankSearchResultsWithLLMOutcome(deps, params)).results
}

const rankedContentIdsByResultId = (
    results: ContentEntity[],
): Record<string, string> =>
    Object.fromEntries(
        results.flatMap((result) => {
            const contentId = getContentEntityValue(result, 'contentId')
            return typeof contentId === 'string'
                ? [[result.id, contentId] as const]
                : []
        }),
    )

const usesCompactPageEntities = (
    compactCards: boolean | undefined,
    projection: SearchResultProjection,
): boolean => compactCards === true && !projection.includeFields?.length

/**
 * Picks a visible page from a ranked list whose ranking did not check the
 * library. The saved-only page lookup is the membership check: a candidate
 * it does not return is no longer saved, and the next candidates take its
 * slot. It looks one saved candidate past the page to tell whether more
 * follow.
 */
async function selectSavedLibraryPage(params: {
    deps: FunctionHandlerDeps
    userId: string
    candidateIds: string[]
    limit: number
    resultContentIdsByResultId: Record<string, string>
    compact: boolean
}): Promise<{
    resultIds: string[]
    entities: ContentEntity[]
    consumedCandidateCount: number
    hasMoreCandidates: boolean
}> {
    const resultIds: string[] = []
    const entities: ContentEntity[] = []
    let cursor = 0
    let consumed = 0
    let hasMoreCandidates = false
    // Keep each lookup within the result limit of the page hydration RPC.
    const batchSize = Math.min(params.limit + 1, 1000)
    while (!hasMoreCandidates && cursor < params.candidateIds.length) {
        const batch = params.candidateIds.slice(cursor, cursor + batchSize)
        const contentIds = batch.map((resultId) => {
            const contentId = params.resultContentIdsByResultId[resultId]
            if (!contentId) {
                throw new Error(
                    `Missing content ID for ranked search result ${resultId}`,
                )
            }
            return contentId
        })
        const savedByContentId = new Map<string, ContentEntity>()
        for (const entity of await params.deps.storage.search.getRankedPageEntities(
            params.userId,
            contentIds,
            params.compact,
        )) {
            const contentId = getContentEntityValue(entity, 'contentId')
            savedByContentId.set(
                typeof contentId === 'string' ? contentId : entity.id,
                entity,
            )
        }
        for (const [index, resultId] of batch.entries()) {
            const entity = savedByContentId.get(contentIds[index])
            if (!entity) continue
            if (resultIds.length === params.limit) {
                hasMoreCandidates = true
                break
            }
            resultIds.push(resultId)
            entities.push(entity)
            consumed = cursor + index + 1
        }
        cursor += batch.length
    }
    if (!hasMoreCandidates) consumed = cursor
    return {
        resultIds,
        entities,
        consumedCandidateCount: consumed,
        hasMoreCandidates,
    }
}

// The counter belongs to the reader's library entry, never to the shared
// document. Consume it before projection and don't expose it in the response.
function collectSocialTarget<T extends ContentEntity>(
    entity: T,
    targets: Map<string, string>,
    contentId: string,
    resultId: string,
): T {
    if (!('backlink_count' in entity)) return entity
    if (
        typeof entity.backlink_count === 'number' &&
        entity.backlink_count > 0
    ) {
        targets.set(contentId, resultId)
    }
    const clean = { ...entity }
    Reflect.deleteProperty(clean, 'backlink_count')
    return clean
}

export async function hydrateRankedSearchPage(params: {
    includeSocialBacklinks?: boolean
    compactCards?: boolean
    deps: FunctionHandlerDeps
    userId: string
    resultIds: string[]
    resultContentIdsByResultId: Record<string, string>
    resultTypesByResultId: Record<string, PersistedContentEntityType>
    retrievalMode: SearchRetrievalDebug['retrievalMode']
    projection: SearchResultProjection
    searchParams: PreparedSearchRequest['searchParams']
    includeNotes?: SearchIncludeNotesOption
    chunkMatches: SearchChunkMatch[]
    /** The page's saved entities, from `selectSavedLibraryPage`. */
    savedLibraryEntities?: ContentEntity[]
}): Promise<SearchExecutionResult> {
    const contentEntityIds = params.resultIds.map((resultId) => {
        const contentEntityId = params.resultContentIdsByResultId[resultId]
        if (!contentEntityId) {
            throw new Error(
                `Missing content ID for ranked search result ${resultId}`,
            )
        }
        return contentEntityId
    })
    const resultTypes = params.resultIds.map((resultId) => {
        const resultType = params.resultTypesByResultId[resultId]
        if (!resultType) {
            throw new Error(
                `Missing content type for ranked search result ${resultId}`,
            )
        }
        return resultType
    })
    if (params.resultIds.length === 0) {
        return {
            results: [],
            extraEntities: [],
            referencedEntities: [],
            referencedTags: [],
            referencesByContentEntityId: {},
            chunkMatches: [],
            resultScores: [],
        }
    }

    const normalizedIncludeNotes = normalizeIncludeNotesOption(
        params.includeNotes,
    )
    const wantsNotes =
        normalizedIncludeNotes.personal || normalizedIncludeNotes.social
    const originalFilters = params.searchParams.filters
    const hasDirectContentEntityScope =
        (originalFilters.contentEntityIds?.length ?? 0) > 0
    const hasSourceSpecificFilters =
        (originalFilters.viewIds?.length ?? 0) > 0 ||
        originalFilters.scopeExpression != null ||
        (originalFilters.includeUserLibrary === false &&
            !hasDirectContentEntityScope)
    const visibleResultIds = new Set(params.resultIds)
    const sortReferencesById = <T extends { id: string }>(references: T[]) =>
        [...references].sort((left, right) => {
            if (left.id < right.id) {
                return -1
            }
            if (left.id > right.id) {
                return 1
            }
            return 0
        })

    const libraryHydrated =
        params.savedLibraryEntities ??
        (await params.deps.storage.search.getRankedPageEntities(
            params.userId,
            contentEntityIds,
            usesCompactPageEntities(params.compactCards, params.projection),
        ))
    const hydratedByContentId = new Map<string, ContentEntity>()
    for (const result of libraryHydrated) {
        const hydratedContentId = getContentEntityValue(result, 'contentId')
        hydratedByContentId.set(
            typeof hydratedContentId === 'string'
                ? hydratedContentId
                : result.id,
            result,
        )
    }

    const missingContentEntityIds = [
        ...new Set(
            contentEntityIds.filter(
                (contentEntityId) => !hydratedByContentId.has(contentEntityId),
            ),
        ),
    ]
    // A membership-checked page holds saved entities only. The direct lookup
    // could return content that is readable but no longer saved.
    if (missingContentEntityIds.length > 0 && params.savedLibraryEntities) {
        throw new Error(
            'A membership-checked search page is missing a selected result',
        )
    }
    if (missingContentEntityIds.length > 0) {
        const directlyHydrated =
            await params.deps.storage.pageInteractions.getDirectContentEntitiesByIds(
                missingContentEntityIds,
                { user_id: params.userId, includeTags: true },
            )
        for (const result of directlyHydrated) {
            hydratedByContentId.set(result.id, result)
        }
    }

    const stillMissingContentIds = [
        ...new Set(
            contentEntityIds.filter(
                (contentEntityId) => !hydratedByContentId.has(contentEntityId),
            ),
        ),
    ]

    if (stillMissingContentIds.length > 0) {
        if (!hasSourceSpecificFilters) {
            throw new Error(
                'Visible search page entity hydration did not return every ranked candidate',
            )
        }

        // Use the source-scoped lookup when direct hydration misses candidates.
        // Pass noQuery: true to hydrate them without rerunning retrieval.
        const prepared: PreparedSearchRequest = {
            userId: params.userId,
            searchMode: 'hybrid',
            offset: 0,
            limit: params.resultIds.length,
            projection: params.projection,
            searchParams: {
                ...params.searchParams,
                compiledSearchPlan: undefined,
                filters: {
                    ...params.searchParams.filters,
                    contentEntityIds,
                },
                offset: 0,
                limit: params.resultIds.length,
            },
        }
        const hydrated = await executeHybridSearchRpcDirect(
            prepared,
            params.deps,
            {
                includeNotes: params.includeNotes,
                noQuery: true,
            },
        )
        const hydratedById = new Map<string, SearchResultEntity>()
        for (const result of hydrated.results) {
            hydratedById.set(result.id, result)
            const hydratedContentId = getContentEntityValue(result, 'contentId')
            if (typeof hydratedContentId === 'string') {
                hydratedById.set(hydratedContentId, result)
            }
        }
        const orderedResults: SearchResultEntity[] = []
        const missingResultIds: string[] = []
        for (let index = 0; index < params.resultIds.length; index += 1) {
            const resultId = params.resultIds[index]
            const contentId = contentEntityIds[index]
            const rpcResult =
                hydratedById.get(resultId) ?? hydratedById.get(contentId)
            if (rpcResult) {
                orderedResults.push(
                    rpcResult.id === resultId
                        ? rpcResult
                        : ({
                              ...rpcResult,
                              id: resultId,
                              contentId,
                          } as unknown as SearchResultEntity),
                )
                continue
            }
            const directEntity = hydratedByContentId.get(contentId)
            if (directEntity) {
                const projected = projectContentEntity(
                    {
                        ...directEntity,
                        id: resultId,
                        contentId,
                    } as unknown as ContentEntity,
                    params.projection,
                )
                orderedResults.push(projected as unknown as SearchResultEntity)
                continue
            }
            missingResultIds.push(resultId)
        }
        if (missingResultIds.length > 0) {
            throw new Error(
                `Visible search page hydration missed ${missingResultIds.length} ranked candidates: ${missingResultIds.slice(0, 5).join(', ')}`,
            )
        }

        return {
            ...hydrated,
            results: orderedResults,
            extraEntities: [],
            referencedEntities: sortReferencesById(hydrated.referencedEntities),
            referencedTags: sortReferencesById(hydrated.referencedTags),
            chunkMatches: params.chunkMatches.filter((match) =>
                visibleResultIds.has(match.resultId),
            ),
        }
    }

    const orderedResults: SearchResultEntity[] = []
    const annotationEntries: Array<{
        resultId: string
        contentEntityId: string
    }> = []
    const nonAnnotationEntries: Array<{
        resultId: string
        contentEntityId: string
    }> = []
    const resultTagIdSet = new Set<string>()
    const socialTargets = new Map<string, string>()

    for (let index = 0; index < params.resultIds.length; index += 1) {
        const resultId = params.resultIds[index]
        const contentId = contentEntityIds[index]
        const resultType = resultTypes[index]
        const rawEntity = hydratedByContentId.get(contentId)
        if (!rawEntity) {
            throw new Error(
                'Visible search page entity hydration did not return every ranked candidate',
            )
        }

        if (Array.isArray(rawEntity.tag_ids)) {
            for (const tagId of rawEntity.tag_ids) {
                if (typeof tagId === 'string' && tagId.length > 0) {
                    resultTagIdSet.add(tagId)
                }
            }
        }

        if (resultType === 'annotation' || rawEntity.type === 'annotation') {
            annotationEntries.push({
                resultId,
                contentEntityId: contentId,
            })
        } else {
            nonAnnotationEntries.push({
                resultId,
                contentEntityId: contentId,
            })
        }

        const projectedEntity = projectContentEntity(
            {
                ...collectSocialTarget(
                    rawEntity,
                    socialTargets,
                    contentId,
                    resultId,
                ),
                id: resultId,
                contentId,
            } as unknown as ContentEntity,
            params.projection,
        )
        orderedResults.push(projectedEntity as unknown as SearchResultEntity)
    }

    const resultTagIds = [...resultTagIdSet]
    const [annotationReferences, noteReferences, referencedTags, backlinks] =
        await Promise.all([
            annotationEntries.length > 0
                ? params.deps.storage.pageInteractions.loadDirectSearchAnnotationReferences(
                      {
                          annotations: annotationEntries,
                          user_id: params.userId,
                          projection: params.projection,
                      },
                  )
                : Promise.resolve({
                      referencedEntities: [] as ContentEntity[],
                      referencesByContentEntityId: {} as NonNullable<
                          ContentReferences['referencesByContentEntityId']
                      >,
                  }),
            wantsNotes && nonAnnotationEntries.length > 0
                ? params.deps.storage.pageInteractions.loadDirectSearchResultNoteReferences(
                      {
                          results: nonAnnotationEntries,
                          user_id: params.userId,
                          includeNotes: normalizeIncludeNotesForRpc(
                              params.includeNotes,
                          ),
                          projection: params.projection,
                      },
                  )
                : Promise.resolve({
                      referencedEntities: [] as ContentEntity[],
                      referencesByContentEntityId: {} as NonNullable<
                          ContentReferences['referencesByContentEntityId']
                      >,
                  }),
            resultTagIds.length > 0
                ? params.deps.storage.pageInteractions.getTagEntities(
                      resultTagIds,
                      { user_id: params.userId },
                  )
                : Promise.resolve([] as TagEntity[]),
            params.includeSocialBacklinks && socialTargets.size
                ? params.deps.storage.search.getSocialBacklinks(
                      params.userId,
                      socialTargets,
                      params.projection,
                  )
                : undefined,
        ])

    const referencedEntitiesById = new Map<string, ContentEntity>()
    for (const entity of backlinks?.referencedEntities ?? []) {
        referencedEntitiesById.set(entity.id, entity)
    }
    for (const entity of annotationReferences.referencedEntities) {
        referencedEntitiesById.set(entity.id, entity)
    }
    for (const entity of noteReferences.referencedEntities) {
        referencedEntitiesById.set(entity.id, entity)
    }

    const referencesByContentEntityId: NonNullable<
        ContentReferences['referencesByContentEntityId']
    > = {}
    for (const source of [
        annotationReferences.referencesByContentEntityId,
        noteReferences.referencesByContentEntityId,
        backlinks?.referencesByContentEntityId ?? {},
    ]) {
        for (const [resultId, refs] of Object.entries(source)) {
            const existing = referencesByContentEntityId[resultId]
            if (!existing) {
                referencesByContentEntityId[resultId] = {
                    contentEntityIds: mergeContentEntityReferences(
                        undefined,
                        refs.contentEntityIds,
                    ),
                    tagIds: [...refs.tagIds],
                }
                continue
            }
            referencesByContentEntityId[resultId] = {
                contentEntityIds: mergeContentEntityReferences(
                    existing.contentEntityIds,
                    refs.contentEntityIds,
                ),
                tagIds: [...new Set([...existing.tagIds, ...refs.tagIds])],
            }
        }
    }

    return {
        results: orderedResults,
        extraEntities: [],
        referencedEntities: sortReferencesById([
            ...referencedEntitiesById.values(),
        ]),
        referencedTags: sortReferencesById(referencedTags),
        referencesByContentEntityId,
        chunkMatches: params.chunkMatches.filter((match) =>
            visibleResultIds.has(match.resultId),
        ),
        resultScores: [],
    }
}

async function loadChunkMatchContextsForResults(params: {
    deps: SearchRerankDeps
    chunkMatches: SearchChunkMatch[]
    results: Array<{ id: string }>
}): Promise<SearchChunkMatchContextsByResultId> {
    const resultIds = new Set(params.results.map((result) => result.id))
    const resultChunkMatches = params.chunkMatches.filter((match) =>
        resultIds.has(match.resultId),
    )
    if (resultChunkMatches.length === 0) {
        return {}
    }

    try {
        return await params.deps.storage.pageInteractions.getSearchChunkMatchContexts(
            {
                matches: resultChunkMatches,
                neighborRadius: 1,
            },
        )
    } catch (error) {
        params.deps.services.logger.error(
            'Failed to load search chunk contexts',
            { error },
        )
        if (
            resultChunkMatches.some(
                (match) => match.namedEntityEvidence?.length,
            )
        ) {
            throw error
        }
        return {}
    }
}

/**
 * Fetches each result's first matched title text and first matched text, in
 * match order, by chunk ID. A chunk whose text is blank or gone passes the
 * lookup to that result's next matched chunk.
 */
async function loadRankingEvidence(params: {
    deps: Pick<FunctionHandlerDeps, 'storage'>
    resultIds: string[]
    matchedChunksByResultId: Record<string, RankingMatchedChunk[]>
}): Promise<{
    textByResultId: Record<string, string[]>
    titleByResultId: Record<string, string>
}> {
    const textByResultId: Record<string, string[]> = {}
    const titleByResultId: Record<string, string> = {}
    const textByChunkId = new Map<string, string>()
    let lookups = params.resultIds.flatMap((resultId) =>
        (['text', 'title'] as const).map((kind) => ({
            resultId,
            kind,
            position: 0,
        })),
    )
    while (lookups.length > 0) {
        const chunkLookups = lookups.flatMap((lookup) => {
            const matchedChunks =
                params.matchedChunksByResultId[lookup.resultId] ?? []
            const chunk = (
                lookup.kind === 'title'
                    ? matchedChunks.filter((matched) => matched.isTitle)
                    : matchedChunks
            )[lookup.position]
            return chunk
                ? [{ ...lookup, searchChunkId: chunk.searchChunkId }]
                : []
        })
        const unreadChunkIds = [
            ...new Set(
                chunkLookups
                    .map((lookup) => lookup.searchChunkId)
                    .filter(
                        (searchChunkId) => !textByChunkId.has(searchChunkId),
                    ),
            ),
        ]
        const rows =
            await params.deps.storage.search.getSearchChunkTexts(unreadChunkIds)
        for (const searchChunkId of unreadChunkIds)
            textByChunkId.set(searchChunkId, '')
        for (const row of rows) textByChunkId.set(row.id, row.text.trim())
        lookups = []
        for (const lookup of chunkLookups) {
            const text = textByChunkId.get(lookup.searchChunkId)
            if (!text) {
                lookups.push({ ...lookup, position: lookup.position + 1 })
            } else if (lookup.kind === 'title') {
                titleByResultId[lookup.resultId] = text
            } else {
                textByResultId[lookup.resultId] = [text]
            }
        }
    }
    return { textByResultId, titleByResultId }
}

function getPrimaryChunkContextsByResultId(
    chunkMatchContextsByResultId: SearchChunkMatchContextsByResultId,
): SearchContentRawOutput['chunkContextsByResultId'] {
    return Object.fromEntries(
        Object.entries(chunkMatchContextsByResultId).flatMap(
            ([resultId, contexts]) =>
                contexts?.[0] != null ? [[resultId, contexts[0]]] : [],
        ),
    )
}

export async function rerankSearchResultPage(params: {
    deps: SearchPageRerankDeps
    query?: string
    shouldRerank: boolean
    rerankWindow: number
    rerankProfile?: SearchRerankProfile
    rerankModelSelection?: SearchPageRerankModelSelection
    results: SearchResultEntity[]
    chunkMatches: SearchChunkMatch[]
    candidateTextByResultId?: Record<string, string[]>
    resultScores?: SearchRetrievalDebugResultScore[]
    retrievalQuery?: Pick<
        PreparedSearchRequest['searchParams'],
        'queryText' | 'queryTextMatchMode' | 'strictIntentApplied'
    >
}): Promise<{
    results: SearchResultEntity[]
    rerankApplied: boolean
    qualityDegraded: boolean
    chunkMatchContextsByResultId: SearchChunkMatchContextsByResultId
    rerankModelSelection?: SearchPageRerankModelSelection
}> {
    const query = params.query?.trim()
    if (!params.shouldRerank || !query || params.results.length <= 1) {
        return {
            results: params.results,
            rerankApplied: false,
            qualityDegraded: false,
            chunkMatchContextsByResultId: {},
        }
    }

    const candidates = params.results.slice(
        0,
        Math.min(params.rerankWindow, MAX_RERANK_WINDOW),
    )
    const rerankProvider = getEnv('SEARCH_RERANK_PROVIDER').trim() || 'jev'
    if (rerankProvider !== 'jev' && rerankProvider !== 'legacy') {
        throw new Error('SEARCH_RERANK_PROVIDER must be jev or legacy')
    }
    const useLightweightCandidateText =
        rerankProvider === 'jev' && params.candidateTextByResultId != null
    const chunkMatchContextsByResultId = useLightweightCandidateText
        ? {}
        : await loadChunkMatchContextsForResults({
              deps: params.deps,
              chunkMatches: params.chunkMatches,
              results: candidates,
          })
    if (
        rerankProvider === 'jev' &&
        params.rerankProfile !== 'source-discovery'
    ) {
        if (!params.deps.userId) {
            throw new Error('Search reranking requires an authenticated user')
        }
        const candidateSummaries = useLightweightCandidateText
            ? candidates.map((entity) =>
                  summarizeLightweightEntityForRerank(
                      entity,
                      params.candidateTextByResultId?.[entity.id],
                  ),
              )
            : await Promise.all(
                  candidates.map((entity) =>
                      summarizeEntityForChunkAwareRerank(
                          entity,
                          chunkMatchContextsByResultId,
                      ),
                  ),
              )
        const outcome = await params.deps.searchWorkflow
            .rerankJev({
                billingContext:
                    params.deps.aiBillingWorkflow.getRequestUserActionBillingContext(
                        {
                            request: params.deps.request,
                            userId: params.deps.userId,
                        },
                    ),
                query,
                candidates: candidateSummaries,
                model:
                    params.rerankModelSelection?.source === 'typesafe'
                        ? params.rerankModelSelection.model
                        : undefined,
                signal: params.deps.request.signal,
            })
            .catch((error: unknown) => {
                if (!params.deps.request.signal.aborted) {
                    params.deps.services.backendSentry.captureException(error, {
                        context: 'search:rerank-jev-failed',
                        extras: { candidateCount: candidates.length },
                    })
                }
                throw error
            })
        const { rankedIds } = outcome
        const retrievalQuery = params.retrievalQuery
        if (
            retrievalQuery?.strictIntentApplied &&
            retrievalQuery.queryTextMatchMode === 'OR' &&
            countSearchQueryTerms(retrievalQuery.queryText ?? '') === 1 &&
            params.resultScores?.length
        ) {
            // For a single required topic, a keyword hit is direct evidence.
            // Use the keyword score from retrieval.
            // Keep Jev's relative order among matches with the same evidence.
            const topicMatchIds = new Set(
                params.resultScores
                    .filter(({ ranking }) => (ranking?.ftsScore ?? 0) > 0)
                    .map(({ resultId }) => resultId),
            )
            rankedIds.sort(
                (left, right) =>
                    Number(topicMatchIds.has(right)) -
                    Number(topicMatchIds.has(left)),
            )
        }
        return {
            results: [
                ...(applyRerankOrder(
                    candidates,
                    rankedIds,
                    false,
                ) as SearchResultEntity[]),
                ...params.results.slice(candidates.length),
            ],
            rerankApplied: true,
            qualityDegraded: false,
            chunkMatchContextsByResultId,
            rerankModelSelection: outcome.rerankModelSelection,
        }
    }

    try {
        const rerankOutcome = await rerankSearchResultsWithLLMOutcome(
            params.deps,
            {
                query,
                candidates,
                rerankProfile: params.rerankProfile,
                chunkMatchContextsByResultId,
                rerankModelSelection:
                    params.rerankModelSelection &&
                    isLegacyRerankModelSelection(params.rerankModelSelection)
                        ? params.rerankModelSelection
                        : undefined,
            },
        )

        if (rerankOutcome.status === 'invalid_response') {
            params.deps.services.backendSentry.captureException(
                new Error(
                    'Search rerank provider returned an invalid response',
                ),
                { context: 'search:rerank-invalid-response-fallback' },
            )
            return {
                results: params.results,
                rerankApplied: false,
                qualityDegraded: true,
                chunkMatchContextsByResultId,
                rerankModelSelection: rerankOutcome.rerankModelSelection,
            }
        }

        return {
            results: [
                ...(rerankOutcome.results as SearchResultEntity[]),
                ...params.results.slice(candidates.length),
            ],
            rerankApplied: true,
            qualityDegraded: false,
            chunkMatchContextsByResultId,
            rerankModelSelection: rerankOutcome.rerankModelSelection,
        }
    } catch (rerankError) {
        if (isAiBillingError(rerankError)) {
            throw rerankError
        }
        params.deps.services.logger.error(
            'Search flow rerank error, falling back to default ranking',
            { error: rerankError },
        )
        if (!isMissingOpenRouterConfigError(rerankError)) {
            params.deps.services.backendSentry.captureException(rerankError, {
                context: 'search:rerank-provider-fallback',
            })
        }
        return {
            results: params.results,
            rerankApplied: false,
            qualityDegraded: true,
            chunkMatchContextsByResultId,
        }
    }
}

const normalizeIncludeNotesOption = (
    value?: SearchIncludeNotesOption,
): { personal: boolean; social: boolean } => {
    if (value === true) {
        return { personal: true, social: true }
    }
    if (value == null || value === false) {
        return { personal: false, social: false }
    }
    return {
        personal: value.personal === true,
        social: value.social === true,
    }
}

const resolveRequestedSearchProjection = (
    input: SearchFlowInput,
): SearchResultProjection =>
    input.projection ?? buildSearchResultProjection(input)

type SessionPageInput = {
    includeSocialBacklinks: boolean
    deps: FunctionHandlerDeps
    userId: string
    payload: SearchSessionSnapshotPayloadV2
    /**
     * The page's results. With `pageLimit`, the candidates in order, from
     * which the page keeps up to `pageLimit` that are still saved.
     */
    resultIds: string[]
    pageLimit?: number
    includeChunkContext: boolean
    compactCards: boolean
    projection: SearchResultProjection
}
async function hydrateSessionPage(
    params: SessionPageInput,
): Promise<HydratedPageEntry> {
    const compactCards = params.compactCards && params.includeChunkContext
    const savedLibraryPage =
        params.pageLimit != null
            ? await selectSavedLibraryPage({
                  deps: params.deps,
                  userId: params.userId,
                  candidateIds: params.resultIds,
                  limit: params.pageLimit,
                  resultContentIdsByResultId:
                      params.payload.resultContentIdsByResultId,
                  compact: usesCompactPageEntities(
                      compactCards,
                      params.projection,
                  ),
              })
            : undefined
    const resultIds = savedLibraryPage?.resultIds ?? params.resultIds
    const resultIdSet = new Set(resultIds)
    const pagedChunkMatches = params.payload.chunkMatches.filter((match) =>
        resultIdSet.has(match.resultId),
    )
    const [hydratedPage, rawChunkMatchContextsByResultId] = await Promise.all([
        hydrateRankedSearchPage({
            includeSocialBacklinks: params.includeSocialBacklinks,
            deps: params.deps,
            userId: params.userId,
            resultIds,
            resultContentIdsByResultId:
                params.payload.resultContentIdsByResultId,
            resultTypesByResultId: params.payload.resultTypesByResultId,
            retrievalMode: params.payload.hydration.retrievalMode,
            projection: params.projection,
            compactCards,
            searchParams: params.payload.hydration.searchParams,
            includeNotes: params.payload.hydration.includeNotes,
            chunkMatches: params.payload.chunkMatches,
            savedLibraryEntities: savedLibraryPage?.entities,
        }),
        params.includeChunkContext && pagedChunkMatches.length > 0
            ? params.deps.storage.pageInteractions.getSearchChunkMatchContexts({
                  matches: pagedChunkMatches,
                  neighborRadius: 0,
              })
            : Promise.resolve<SearchChunkMatchContextsByResultId>({}),
    ])
    const referencesByResultId: ReferencesByResultId = Object.fromEntries(
        Object.entries(hydratedPage.referencesByContentEntityId).map(
            ([contentEntityId, references]) => [
                contentEntityId,
                {
                    contentEntityIds: references.contentEntityIds,
                    tagIds: references.tagIds,
                },
            ],
        ),
    )
    const chunkMatchContextsByResultId: SearchChunkMatchContextsByResultId =
        Object.fromEntries(
            Object.entries(rawChunkMatchContextsByResultId).flatMap(
                ([resultId, contexts]) =>
                    contexts && contexts.length > 0
                        ? [
                              [
                                  resultId,
                                  contexts.slice(
                                      0,
                                      MAX_STREAM_RESULT_CHUNK_MATCHES,
                                  ),
                              ] as const,
                          ]
                        : [],
            ),
        )
    const compact = <T extends ContentEntity>(entity: T) =>
        params.compactCards && !params.projection.includeFields?.length
            ? compactCachedSessionEntity(entity)
            : (stripTranscriptPayloadFromEntity(entity) as T)
    return {
        resultIds: [...resultIds],
        ...(savedLibraryPage
            ? {
                  savedLibraryPage: {
                      consumedCandidateCount:
                          savedLibraryPage.consumedCandidateCount,
                      hasMoreCandidates: savedLibraryPage.hasMoreCandidates,
                  },
              }
            : {}),
        includeNotes: params.payload.hydration.includeNotes,
        projection: params.projection,
        includeChunkContext: params.includeChunkContext,
        results: hydratedPage.results.map((result) => compact(result)),
        extraEntities: hydratedPage.extraEntities.map((entity) =>
            compact(entity),
        ),
        referencesByResultId,
        referencedEntities: hydratedPage.referencedEntities.map((entity) =>
            compact(entity),
        ),
        referencedTags: hydratedPage.referencedTags,
        chunkMatchContextsByResultId,
    }
}

function sessionPageKey(
    blockStart: number | undefined,
    ids: string[],
    includeChunkContext: boolean,
    compact: boolean,
    projection: SearchResultProjection,
) {
    return JSON.stringify([
        blockStart,
        ids,
        includeChunkContext,
        compact,
        projection,
    ])
}

function getSessionPage(
    entry: MemorySearchSession,
    params: SessionPageInput,
): Promise<HydratedPageEntry> {
    // A reused ranking can outlive a save. Only reuse the ranked IDs so the
    // page hydration checks membership on every response.
    if (params.pageLimit != null) return hydrateSessionPage(params)
    const key = sessionPageKey(
        params.payload.rerankedBlock?.start,
        params.resultIds,
        params.includeChunkContext,
        params.compactCards,
        params.projection,
    )
    const cached = entry.pages.get(key)
    if (cached) {
        entry.pages.delete(key)
        entry.pages.set(key, cached)
        return Promise.resolve(cached)
    }
    const promise = hydrateSessionPage(params)
    params.deps.searchWorkflow.searchSessionStore.setPage(entry, key, promise)
    return promise
}

function scheduleNextPage(
    params: SessionPageInput & {
        entry: MemorySearchSession
        onBuild?: (build: () => Promise<void>) => void
    },
) {
    if (
        params.pageLimit != null ||
        !params.resultIds.length ||
        params.resultIds.length > MAX_PREWARMED_HYDRATED_PAGE_RESULTS
    )
        return
    params.onBuild?.(async () => {
        if (
            !params.deps.searchWorkflow.searchSessionStore.isCurrent(
                params.entry,
            )
        )
            return
        try {
            await getSessionPage(params.entry, params)
        } catch (error) {
            params.deps.services.backendSentry.captureException(error, {
                context: 'search:session-page-prewarm',
            })
        }
    })
}

async function outputFromSession(params: {
    input: SearchFlowInput
    deps: FunctionHandlerDeps
    session: SearchSessionRankedList
    ids: string[]
    offset: number
    limit: number
    compactCards: boolean
    onBuild?: (build: () => Promise<void>) => void
}): Promise<SearchContentRawOutput> {
    const { entry, payload } = params.session
    // A membership-checked list fills the page from the candidates after
    // the offset; offsets count the candidates each page consumed.
    const pageLimit = payload.pageMembershipCheck ? params.limit : undefined
    const candidatesFrom = (offset: number) =>
        pageLimit != null
            ? params.ids.slice(offset)
            : params.ids.slice(offset, offset + params.limit)
    const hydration = {
        includeSocialBacklinks:
            !!params.input.query?.trim() &&
            params.input.includeUserLibrary !== false,
        deps: params.deps,
        userId: entry.userId,
        payload,
        pageLimit,
        includeChunkContext: params.input.includeChunkContext === true,
        compactCards: params.compactCards,
        projection: resolveRequestedSearchProjection(params.input),
    }
    const page = await getSessionPage(entry, {
        ...hydration,
        resultIds: candidatesFrom(params.offset),
    })
    const ids = page.resultIds
    const nextOffset =
        params.offset +
        (page.savedLibraryPage?.consumedCandidateCount ?? ids.length)
    scheduleNextPage({
        ...hydration,
        entry,
        resultIds: candidatesFrom(nextOffset),
        onBuild: params.onBuild,
    })
    return {
        results: page.results,
        extraEntities: page.extraEntities,
        referencesByResultId: page.referencesByResultId,
        referencedEntities: page.referencedEntities,
        referencedTags: page.referencedTags,
        chunkMatchContextsByResultId: page.chunkMatchContextsByResultId,
        chunkContextsByResultId: getPrimaryChunkContextsByResultId(
            page.chunkMatchContextsByResultId,
        ),
        rerankQualityDegraded: false,
        meta: {
            offset: params.offset,
            limit: params.limit,
            returnedCount: page.results.length,
            hasMore:
                (page.savedLibraryPage
                    ? page.savedLibraryPage.hasMoreCandidates
                    : nextOffset < params.ids.length) ||
                payload.listComplete === false,
            nextOffset,
            searchSessionId: entry.id,
            searchSessionExpiresAt: new Date(entry.expiresAt).toISOString(),
            searchSessionReused: true,
            searchQueryEventId: entry.userQueryEventId,
            baseResultIds: ids,
            searchRewriteStatus: payload.searchRewriteStatus,
            searchRewriteWarning: payload.searchRewriteWarning,
            searchQualityWarning: payload.searchQualityWarning,
            rerankApplied: false,
            remainingUsageBalance: EMPTY_SEARCH_REMAINING_USAGE_BALANCE,
            usageMicrosCharged: 0,
            ...(params.input.debugSearchRetrieval
                ? { retrievalDebug: payload.retrievalDebug }
                : {}),
        },
    }
}

export type SearchFlowInput = SearchContentInput & {
    enableRerank?: boolean
    forceRerank?: boolean
    persistSearchSession?: boolean
    /**
     * Controls reuse of a stored search session for the same query. Both
     * reranked and non-reranked search sessions are reused by default on
     * repeat submits, paging, and filter narrowing (unless invalidated by a
     * library or view change); false explicitly bypasses cached sessions and
     * starts afresh.
     */
    reuseSearchSession?: boolean
    rerankProfile?: SearchRerankProfile
    rerankWindow?: number
    includeTags?: boolean
    projection?: SearchResultProjection
}

export const resolveInitialSearchPaginationMeta = (params: {
    shouldPageRankedResults: boolean
    shouldCreateSearchSession: boolean
    sessionPersistenceFailed: boolean
    searchSessionId?: string
    searchSessionExpiresAt?: string
    requestedOffset: number
    requestedLimit: number
    visibleBaseResultCount: number
    totalBaseResultCount: number
}): Pick<
    SearchContentRawOutput['meta'],
    | 'hasMore'
    | 'nextOffset'
    | 'searchSessionId'
    | 'searchSessionExpiresAt'
    | 'searchPaginationWarning'
> => {
    const hasUndisplayedResults =
        params.requestedOffset + params.visibleBaseResultCount <
        params.totalBaseResultCount
    const hasFullPage = params.visibleBaseResultCount >= params.requestedLimit
    const hasSessionBackedPaging =
        !params.shouldCreateSearchSession ||
        (params.searchSessionId != null && !params.sessionPersistenceFailed)

    return {
        hasMore: params.shouldCreateSearchSession
            ? params.shouldPageRankedResults &&
              hasSessionBackedPaging &&
              hasUndisplayedResults
            : hasFullPage,
        ...(!params.sessionPersistenceFailed
            ? {
                  nextOffset:
                      params.requestedOffset + params.visibleBaseResultCount,
                  searchSessionId: params.searchSessionId,
                  searchSessionExpiresAt: params.searchSessionExpiresAt,
              }
            : {}),
        ...(params.sessionPersistenceFailed && hasUndisplayedResults
            ? {
                  searchPaginationWarning:
                      'search_pagination_unavailable' as const,
              }
            : {}),
    }
}

function mergeDeepSearchCandidates(
    primary: Awaited<ReturnType<typeof executePreparedSearch>>,
    semantic: Awaited<ReturnType<typeof executePreparedSearch>>,
    limit: number,
) {
    const results: SearchResultEntity[] = []
    const seen = new Set<string>()
    for (
        let index = 0;
        index < Math.max(primary.results.length, semantic.results.length) &&
        results.length < limit;
        index += 1
    ) {
        for (const result of [
            primary.results[index],
            semantic.results[index],
        ]) {
            if (result && !seen.has(result.id) && results.length < limit) {
                seen.add(result.id)
                results.push(result)
            }
        }
    }
    const mergeById = <T extends { id: string }>(first: T[], second: T[]) => [
        ...new Map(
            [...second, ...first].map((item) => [item.id, item]),
        ).values(),
    ]
    const scores = new Map(
        [
            ...(semantic.retrievalDebug.resultScores ?? []),
            ...(primary.retrievalDebug.resultScores ?? []),
        ].map((score) => [score.resultId, score]),
    )
    const matches = new Map(
        [...primary.chunkMatches, ...semantic.chunkMatches]
            .filter((match) => seen.has(match.resultId))
            .map((match) => [
                `${match.resultId}:${match.contentEntityId}:${match.sourceContentEntityId}`,
                match,
            ]),
    )
    return {
        results,
        extraEntities: mergeById(primary.extraEntities, semantic.extraEntities),
        referencedEntities: mergeById(
            primary.referencedEntities,
            semantic.referencedEntities,
        ),
        referencedTags: mergeById(
            primary.referencedTags,
            semantic.referencedTags,
        ),
        referencesByContentEntityId: {
            ...semantic.referencesByContentEntityId,
            ...primary.referencesByContentEntityId,
        },
        chunkMatches: [...matches.values()],
        rankingMatchedChunksByResultId: {
            ...semantic.rankingMatchedChunksByResultId,
            ...primary.rankingMatchedChunksByResultId,
        },
        lexicalCoverageEvidenceByResultId: {
            ...semantic.lexicalCoverageEvidenceByResultId,
            ...primary.lexicalCoverageEvidenceByResultId,
        },
        resultScores: results.flatMap((result) => {
            const score = scores.get(result.id)
            return score ? [score] : []
        }),
    }
}

/** Whether a request filters its query's results beyond the list's scope. */
const hasSearchSessionNarrowingFilters = (
    input: SearchFlowInput,
    baseInput: SearchFlowInput,
): boolean =>
    JSON.stringify(input.scopeExpression ?? null) !==
        JSON.stringify(baseInput.scopeExpression ?? null) ||
    Boolean(input.tagName || input.tagId || input.tag) ||
    (input.tag_ids?.length ?? 0) > 0 ||
    (input.contentTypes?.length ?? 0) > 0 ||
    (input.siteDomains?.length ?? 0) > 0 ||
    (input.namedEntityIds?.length ?? 0) > 0 ||
    input.dateFrom != null ||
    input.dateTo != null ||
    input.timeRange?.start != null ||
    input.timeRange?.end != null

const prepareSearchSessionFilters = async (params: {
    input: SearchFlowInput
    deps: FunctionHandlerDeps
    userId: string
}): Promise<PreparedSearchRequest['searchParams']['filters']> =>
    (
        await new SearchRequestPreparationLogic({
            userId: params.userId,
            getTagIdsByName: (resolvedUserId, tagNames) =>
                params.deps.storage.pageInteractions.getTagIdsByName(
                    resolvedUserId,
                    tagNames,
                ),
        }).prepareSearchRequestBase(params.input)
    ).searchParams.filters

/**
 * The content that passes a request's filters, from the same scope
 * resolution that a fresh search of the request would use.
 */
const loadSearchScopeContentIds = async (params: {
    input: SearchFlowInput
    deps: FunctionHandlerDeps
    userId: string
    listContentIds: string[]
}): Promise<Set<string>> => {
    const authContext = getDirectRpcAuthContext(params.deps)
    let filters = await prepareSearchSessionFilters(params)
    // Only the list's own content can pass, so the filters are checked
    // against that content alone and not against the whole library.
    let contentEntityIds = params.listContentIds
    if ((filters.namedEntityIds?.length ?? 0) > 0) {
        const namedEntityContentIds = new Set(
            await getRequestScopedPageInteractionsStorage(
                params.deps,
            ).resolveNamedEntityScopedContentEntityIds({
                user_id: params.userId,
                filters,
                withinContentEntityIds: params.listContentIds,
            }),
        )
        contentEntityIds = contentEntityIds.filter((contentId) =>
            namedEntityContentIds.has(contentId),
        )
    }
    if (contentEntityIds.length === 0) {
        return new Set()
    }
    filters = await params.deps.searchWorkflow.resolveSearchFilterViewKeywords({
        userId: params.userId,
        filters: {
            ...filters,
            // contentEntityIdsOnly ignores viewIds in SQL; avoid resolving them.
            viewIds: [],
            contentEntityIds,
            includeUserLibrary: false,
        },
    })
    const scope = compileQdrantSearchScope(
        await params.deps.services.search.executeSearchRpc({
            apiUrl: getSearchRouting(params.deps).restUrl,
            rpcName: 'qdrant_search_content_scope_v1',
            apiKey: authContext.apiKey,
            authorizationHeader: authContext.authorizationHeader,
            payload: {
                p_search_params: {
                    p_user_id: params.userId,
                    ...buildSearchFilterRpcParams(filters),
                    // The scope starts from the list's content alone, so a
                    // tag filter does not collect every item of the tag.
                    p_ranking_config: {
                        siteDomains: filters.siteDomains,
                        contentEntityIdsOnly: true,
                    },
                },
            },
        }),
    )

    return new Set(scope.contentIds)
}

/**
 * Answers a request from the ranked result list of its query, when a recent
 * search stored one that covers the request.
 */
async function sessionView(params: {
    input: SearchFlowInput
    baseInput: SearchFlowInput
    deps: FunctionHandlerDeps
    userId: string
    session: SearchSessionRankedList
    signature: string
    memoize: boolean
}) {
    const { session, signature } = params
    const cache = params.memoize ? session.entry.filteredViews : undefined
    const cached = cache?.get(signature)
    if (cached) return cached
    let eligibleContentIds: Set<string> | undefined
    if (hasSearchSessionNarrowingFilters(params.input, params.baseInput)) {
        const pureContentTypeNarrowingTypes =
            resolvePureContentTypeNarrowingTypes({
                input: params.input,
                baseInput: params.baseInput,
            })
        if (pureContentTypeNarrowingTypes) {
            eligibleContentIds = resolveEligibleContentIdsFromResultTypes({
                contentIdByResultId: session.payload.resultContentIdsByResultId,
                resultTypesByResultId: session.payload.resultTypesByResultId,
                allowedContentTypes: pureContentTypeNarrowingTypes,
            })
        }
        if (eligibleContentIds == null) {
            eligibleContentIds = await loadSearchScopeContentIds({
                input: params.input,
                deps: params.deps,
                userId: params.userId,
                listContentIds: [
                    ...new Set(
                        Object.values(
                            session.payload.resultContentIdsByResultId,
                        ),
                    ),
                ],
            })
        }
    }
    const view = resolveSearchSessionView({
        rankedResultIds: session.payload.baseResultIds,
        contentIdByResultId: session.payload.resultContentIdsByResultId,
        eligibleContentIds,
        shownFirstPageResultIds:
            session.payload.originRequestHash === signature
                ? session.payload.originFirstPageResultIds
                : undefined,
    })
    const result = { ids: view, eligibleContentIds }
    if (cache && session.entry.filteredViews === cache) {
        cache.set(signature, result)
        params.deps.searchWorkflow.searchSessionStore.resize(session.entry)
    }
    return result
}

const hasQueryDerivedSearchFilters = (
    searchFilters: PreparedSearchRequest['searchParams']['filters'],
    requestFilters: PreparedSearchRequest['searchParams']['filters'],
): boolean =>
    searchFilters.mediaIntent != null ||
    JSON.stringify(searchFilters.contentTypes) !==
        JSON.stringify(requestFilters.contentTypes) ||
    JSON.stringify(searchFilters.timeRange) !==
        JSON.stringify(requestFilters.timeRange)

type ExecutedSearch = Awaited<ReturnType<typeof executePreparedSearch>>

function buildSessionPayload(params: {
    input: SearchFlowInput
    prepared: PreparedSearchRequest
    listSearch: ExecutedSearch
    ranked: Awaited<ReturnType<typeof applyPostRetrievalRanking>>
    retrievalTiming?: SearchRetrievalTiming
    libraryChangeMarker?: string
    signature: string
    firstPage?: {
        executedSearch: ExecutedSearch
        results: SearchResultEntity[]
    }
}): SearchSessionSnapshotPayloadV2 {
    const { listSearch, ranked, retrievalTiming } = params
    // The search whose query plan and rewrite outcome the list keeps.
    const originSearch = params.firstPage?.executedSearch ?? listSearch
    const executedParams = originSearch.executedSearchParams
    const resultContentIdsByResultId: Record<string, string> = {}
    const resultTypesByResultId: Record<string, PersistedContentEntityType> = {}
    const addResult = (result: ContentEntity): boolean => {
        const contentId = getContentEntityValue(result, 'contentId')
        if (
            typeof contentId !== 'string' ||
            !isPersistedContentEntityType(result.type)
        ) {
            return false
        }
        resultContentIdsByResultId[result.id] = contentId
        resultTypesByResultId[result.id] = result.type
        return true
    }
    for (const result of ranked.results) {
        if (!addResult(result)) {
            throw new Error('Ranked result list holds an invalid result')
        }
    }
    const rankedResultIds = new Set(ranked.results.map((result) => result.id))
    // The first page came from a smaller candidate pool. Its results stay
    // first for its own later pages, also when the full ranking orders them
    // differently or does not hold them.
    const firstPageResultIds = params.firstPage?.results
        .filter((result) => rankedResultIds.has(result.id) || addResult(result))
        .map((result) => result.id)
    const firstPageOnlyResultIds = new Set(
        (firstPageResultIds ?? []).filter(
            (resultId) => !rankedResultIds.has(resultId),
        ),
    )
    const chunkMatchCountByResultId = new Map<string, number>()
    const chunkMatches = [
        ...listSearch.chunkMatches,
        ...(params.firstPage?.executedSearch.chunkMatches ?? []).filter(
            (match) => firstPageOnlyResultIds.has(match.resultId),
        ),
    ].filter((match) => {
        const count = (chunkMatchCountByResultId.get(match.resultId) ?? 0) + 1
        chunkMatchCountByResultId.set(match.resultId, count)
        return count <= SEARCH_SESSION_CHUNK_MATCHES_PER_RESULT
    })
    const semanticQueryText =
        executedParams.compiledSearchPlan?.semanticQueryText?.trim()

    return {
        version: SEARCH_SESSION_PAYLOAD_V2,
        baseResultIds: ranked.results.map((result) => result.id),
        resultContentIdsByResultId,
        resultTypesByResultId,
        resultScores: [],
        chunkMatches,
        hydration: {
            retrievalMode: listSearch.retrievalDebug.retrievalMode,
            projection: params.prepared.projection,
            searchParams: listSearch.executedSearchParams,
            includeNotes: params.input.includeNotes,
        },
        libraryChangeMarker: params.libraryChangeMarker,
        ...(listSearch.pageMembershipCheckApplied
            ? { pageMembershipCheck: true }
            : {}),
        listComplete:
            retrievalTiming != null &&
            retrievalTiming.candidateLimit > 0 &&
            retrievalTiming.moreCandidates === false &&
            retrievalTiming.results < listSearch.executedSearchParams.limit,
        ...(firstPageResultIds
            ? {
                  originRequestHash: params.signature,
                  originFirstPageResultIds: firstPageResultIds,
              }
            : {}),
        ...(listSearch.executedSearchParams.queryEmbedding && semanticQueryText
            ? {
                  queryEmbeddingText: semanticQueryText,
                  queryEmbeddingModel: EMBED_MODEL,
              }
            : {}),
        searchRewriteStatus: originSearch.searchRewriteStatus,
        searchRewriteWarning: originSearch.searchRewriteWarning,
        searchQualityWarning: originSearch.searchQualityWarning,
    }
}

async function executeSessionPool(
    prepared: PreparedSearchRequest,
    deps: FunctionHandlerDeps,
    input: SearchFlowInput,
    limit: number,
    pageMembershipCheck: boolean,
) {
    let timing: SearchRetrievalTiming | undefined
    const search = await executePreparedSearch(
        {
            ...prepared,
            offset: 0,
            limit,
            searchParams: { ...prepared.searchParams, offset: 0, limit },
        },
        deps,
        {
            includeExtraEntities: false,
            includeNotes: input.includeNotes,
            rankingOnly: true,
            rankingCandidateLimit: limit,
            pageMembershipCheck,
            onRetrievalTiming: (value) => {
                timing = value
            },
        },
    )
    if (!search.rankingOnlyApplied)
        throw new Error('Session retrieval did not return ranked candidates')
    const ranked = await applyPostRetrievalRanking({
        query: input.query,
        executedSearch: search,
    })
    return { search, ranked, timing }
}

async function applyPostRetrievalRanking(params: {
    query?: string
    sortBy?: SearchFlowInput['sortBy']
    executedSearch: Awaited<ReturnType<typeof executePreparedSearch>>
}) {
    const { executedSearch } = params
    const postRetrievalRankingStartedAt = Date.now()
    const prePaginationCoverageConfig =
        executedSearch.prePaginationCoverageConfig
    const coverageBoost = prePaginationCoverageConfig
        ? {
              results: executedSearch.results,
              diagnostic: {
                  source: 'sql_pre_pagination' as const,
                  queryTerms: prePaginationCoverageConfig.internalCoverageTerms,
                  applied: true,
                  results: [],
              },
          }
        : shouldApplyLexicalTermCoverageBoost({
                matchMode:
                    executedSearch.retrievalDebug.executedQuery.matchMode,
                sortBy: params.sortBy,
                rewriteClassification:
                    executedSearch.retrievalDebug.searchRewrite?.decision
                        ?.classification,
            })
          ? await applyLexicalTermCoverageBoostWithDiagnostic({
                query: executedSearch.retrievalDebug.executedQuery.text,
                results: executedSearch.results,
                coverageEvidenceByResultId:
                    executedSearch.lexicalCoverageEvidenceByResultId,
                resultScores: executedSearch.retrievalDebug.resultScores,
            })
          : {
                results: executedSearch.results,
                diagnostic: {
                    queryTerms: [],
                    applied: false,
                    results: [],
                },
            }
    executedSearch.retrievalDebug.lexicalTermCoverageBoost =
        coverageBoost.diagnostic
    if (executedSearch.retrievalDebug.timings) {
        executedSearch.retrievalDebug.timings.postRetrievalRankingMs =
            Date.now() - postRetrievalRankingStartedAt
    }

    return {
        results: coverageBoost.results,
        resultScores: executedSearch.retrievalDebug.resultScores,
    }
}

type SearchFlowOutput = SearchContentRawOutput & {
    meta: SearchContentRawOutput['meta'] & { searchSessionRebuilt?: boolean }
}
export type SharedSearchExecution = {
    output: SearchFlowOutput
    afterResponse?: () => Promise<void>
    chunks?: Promise<DeferredSearchChunkContexts>
    timings?: SearchServerPhaseTimings
}

const prepareSearchFlow = (
    input: SearchFlowInput,
    deps: FunctionHandlerDeps,
    options: SearchFlowOptions = {},
) =>
    runPrepareSearchFlow(input, deps, options, {
        getSearchRetrievalConfiguration,
        applySearchRankingExperimentConfig,
        resolveNamedEntitySearchAccess,
        buildSearchSessionRequestHash,
    })

type SearchFlowContext = Awaited<ReturnType<typeof prepareSearchFlow>>

export async function runSearchFlow(
    input: SearchFlowInput,
    deps: FunctionHandlerDeps,
    options: SearchFlowOptions = {},
): Promise<SearchFlowOutput> {
    const { searchSessionStore } = deps.searchWorkflow
    const context = await prepareSearchFlow(input, deps, options)
    if (context.listener.configured && !context.listener.isHealthy()) {
        context.key = undefined
        context.searchSessionBaseInput = undefined
        context.rerankSessionKey = undefined
    }
    const { key, userId, requestedOffset, effectiveDeps } = context
    // A new query makes the previous query's result-list build obsolete.
    if (key && requestedOffset === 0)
        searchSessionStore.cancelOtherListBuild(userId, key)
    const execute = async (
        options: SearchFlowOptions,
        effectiveDeps: FunctionHandlerDeps,
    ) => {
        if (context.listener.configured && !context.listener.isHealthy()) {
            return executeSearchFlow(
                {
                    ...context,
                    key: undefined,
                    rerankSessionKey: undefined,
                    searchSessionBaseInput: undefined,
                },
                options,
                effectiveDeps,
            )
        }
        const writer = key
            ? searchSessionStore.beginWrite(
                  userId,
                  effectiveDeps.request.signal,
              )
            : undefined
        try {
            return await executeSearchFlow(
                context,
                options,
                effectiveDeps,
                writer,
            )
        } finally {
            writer?.finish()
        }
    }
    if (!key || requestedOffset !== 0) return execute(options, effectiveDeps)
    const { searchRequestId: _traceId, ...requestInput } =
        input as SearchFlowInput & { searchRequestId?: string }
    const requestKey = normalizeHashInput([
        key,
        requestInput,
        !!options.compactCards,
        !!options.onDeferredChunkContexts,
        !!options.onSearchSessionBuild,
    ])
    const shared = await searchSessionStore.coalesce(
        userId,
        requestKey,
        deps.request.signal,
        async (signal) => {
            const effects: Omit<SharedSearchExecution, 'output'> = {}
            const output = await execute(
                {
                    ...options,
                    onServerTimings: (timings) => {
                        effects.timings = timings
                    },
                    onDeferredChunkContexts:
                        options.onDeferredChunkContexts &&
                        ((chunks) => {
                            effects.chunks = chunks
                        }),
                    onSearchSessionBuild:
                        options.onSearchSessionBuild &&
                        ((build) => {
                            let task: Promise<void> | undefined
                            effects.afterResponse = () => (task ??= build())
                        }),
                },
                {
                    ...effectiveDeps,
                    request: new Request(deps.request.url, {
                        method: deps.request.method,
                        headers: deps.request.headers,
                        signal,
                    }),
                },
            )
            return { output, ...effects }
        },
    )
    if (shared.afterResponse)
        options.onSearchSessionBuild?.(shared.afterResponse)
    if (shared.chunks) options.onDeferredChunkContexts?.(shared.chunks)
    if (shared.timings) options.onServerTimings?.(shared.timings)
    return shared.output
}

type SessionWriter = ReturnType<SearchSessionStore['beginWrite']>
async function executeSearchFlow(
    context: SearchFlowContext,
    options: SearchFlowOptions,
    effectiveDeps: FunctionHandlerDeps,
    writer?: SessionWriter,
) {
    const { searchSessionStore } = effectiveDeps.searchWorkflow
    const {
        input,
        key,
        listener,
        userId,
        requestedLimit,
        requestedOffset,
        flowStartedAt,
        candidateBlockStart,
        blockWidth,
        rerankSessionKey,
        searchSessionBaseInput,
        signature,
        searchMode,
        namedEntityIndexingEnabled,
        pageMembershipCheck,
    } = context
    const compactCards = options.compactCards === true
    let entry =
        key && input.reuseSearchSession !== false
            ? input.searchSessionId
                ? searchSessionStore.get(userId, input.searchSessionId, key)
                : searchSessionStore.findLatest(userId, key)
            : undefined
    let session: SearchSessionRankedList | undefined
    if (entry) {
        const payload = await awaitSessionBuild(
            entry,
            effectiveDeps.request.signal,
        )
        if (!listener.configured) {
            const marker =
                await effectiveDeps.storage.search.getUserLibraryChangeMarker(
                    userId,
                )
            searchSessionStore.observeLibraryMarker(userId, marker)
        }
        if (
            (!listener.configured &&
                payload.libraryChangeMarker !==
                    searchSessionStore.libraryMarker(userId)) ||
            !searchSessionStore.isCurrent(entry)
        ) {
            searchSessionStore.delete(entry)
            entry = undefined
        } else {
            session = { entry, payload }
        }
    }
    const rankedSession = rerankSessionKey ? session : undefined
    const searchSessionListExists = session != null
    const rebuilding = Boolean(
        key &&
        !session &&
        input.searchSessionId &&
        requestedOffset > 0 &&
        input.reuseSearchSession !== false,
    )
    const reportSession = (source: 'rebuilt' | 'memory') =>
        options.onServerTimings?.({
            sessionSource: source,
            sessionMs: Date.now() - flowStartedAt,
        })
    const outputFromRankedBlock = async (session: SearchSessionRankedList) => {
        const payload =
            candidateBlockStart === session.payload.rerankedBlock?.start
                ? session.payload
                : session.payload.followingBlocks?.[candidateBlockStart]
        const block = payload?.rerankedBlock
        if (!payload || !block) return undefined
        const localOffset = requestedOffset - candidateBlockStart
        const output = await outputFromSession({
            input,
            deps: effectiveDeps,
            session: { ...session, payload },
            ids: payload.baseResultIds,
            offset: localOffset,
            limit: requestedLimit,
            compactCards,
            onBuild: options.onSearchSessionBuild,
        })
        const consumed =
            localOffset + requestedLimit >= payload.baseResultIds.length
        return {
            ...output,
            meta: {
                ...output.meta,
                offset: requestedOffset,
                rerankApplied: block.rerankApplied,
                baseResultIds: block.candidateIds.slice(
                    localOffset,
                    localOffset + requestedLimit,
                ),
                hasMore: !consumed || block.candidateIds.length === blockWidth,
                nextOffset: consumed
                    ? candidateBlockStart + block.candidateIds.length
                    : requestedOffset + requestedLimit,
            },
        }
    }
    if (rankedSession) {
        const version = rankedSession.entry.filteredViews
        const output = await outputFromRankedBlock(rankedSession)
        if (
            output &&
            writer?.valid() &&
            version === rankedSession.entry.filteredViews
        ) {
            reportSession('memory')
            return output
        }
    }
    const extendingSession =
        rankedSession?.payload.nextBlockStart === candidateBlockStart
            ? rankedSession
            : undefined
    const outputFromList = async (list: SearchSessionRankedList) => {
        if (!searchSessionBaseInput) return
        const view = await sessionView({
            input,
            baseInput: searchSessionBaseInput,
            deps: effectiveDeps,
            userId,
            session: list,
            signature,
            memoize: listener.isHealthy(),
        })
        if (
            !list.payload.listComplete &&
            (requestedOffset === 0 || view.eligibleContentIds
                ? view.ids.length < requestedOffset + requestedLimit
                : requestedOffset >= view.ids.length)
        )
            return
        return outputFromSession({
            input,
            deps: effectiveDeps,
            session: list,
            ids: view.ids,
            offset: requestedOffset,
            limit: requestedLimit,
            compactCards,
            onBuild: options.onSearchSessionBuild,
        })
    }
    if (session && searchSessionBaseInput) {
        const version = session.entry.filteredViews
        const output = await outputFromList(session)
        if (
            output &&
            writer?.valid() &&
            version === session.entry.filteredViews
        ) {
            reportSession('memory')
            return output
        }
    }
    const baseline = listener.configured
        ? undefined
        : searchSessionStore.libraryMarker(userId)
    let rebuiltEntry: MemorySearchSession | undefined
    if (
        rebuilding &&
        key &&
        searchSessionBaseInput &&
        input.searchSessionId &&
        writer?.valid()
    ) {
        const rebuild = async () => {
            const firstInput = { ...input, offset: 0, limit: requestedLimit }
            const narrowed = hasSearchSessionNarrowingFilters(
                input,
                searchSessionBaseInput,
            )
            let deepWork: ReturnType<typeof executeSessionPool> | undefined
            let firstTiming: SearchRetrievalTiming | undefined
            const deepFrom = async (prepared: PreparedSearchRequest) => {
                const filters = narrowed
                    ? await prepareSearchSessionFilters({
                          input: searchSessionBaseInput,
                          deps: effectiveDeps,
                          userId,
                      })
                    : prepared.searchParams.filters
                return executeSessionPool(
                    {
                        ...prepared,
                        searchParams: { ...prepared.searchParams, filters },
                    },
                    effectiveDeps,
                    input,
                    SEARCH_SESSION_CANDIDATE_LIMIT,
                    pageMembershipCheck,
                )
            }
            const firstPool = async (prepared: PreparedSearchRequest) => {
                deepWork = deepFrom(prepared)
                void deepWork.catch(() => undefined)
                if (
                    narrowed ||
                    !canSearchReturnRankingOnly(prepared, effectiveDeps)
                )
                    return undefined
                return {
                    prepared: {
                        ...prepared,
                        offset: 0,
                        limit: FIRST_PAGE_CANDIDATE_LIMIT,
                        searchParams: {
                            ...prepared.searchParams,
                            offset: 0,
                            limit: FIRST_PAGE_CANDIDATE_LIMIT,
                        },
                    },
                    executionOptions: {
                        includeExtraEntities: false,
                        includeNotes: input.includeNotes,
                        rankingOnly: true,
                        rankingCandidateLimit: FIRST_PAGE_CANDIDATE_LIMIT,
                        pageMembershipCheck,
                        onRetrievalTiming: (value: SearchRetrievalTiming) => {
                            firstTiming = value
                        },
                    },
                }
            }
            const pageOptions = {
                includeExtraEntities: false,
                includeNotes: input.includeNotes,
            }
            const first =
                searchMode === 'hybrid'
                    ? await prepareAndExecuteSearchWithRewriteGate({
                          input: firstInput,
                          deps: effectiveDeps,
                          namedEntityIndexingEnabled,
                          executionOptions: pageOptions,
                          resolveFinalSearch: firstPool,
                      })
                    : await (async () => {
                          const prepared = await prepareLexicalSearchRequest(
                              firstInput,
                              effectiveDeps,
                              userId,
                              namedEntityIndexingEnabled,
                          )
                          const pool = await firstPool(prepared)
                          return {
                              prepared,
                              executedSearch: await executePreparedSearch(
                                  pool?.prepared ?? prepared,
                                  effectiveDeps,
                                  pool?.executionOptions ?? pageOptions,
                              ),
                          }
                      })()
            // A retrieval-first rewrite only selects its final plan after its first pass.
            const [rankedFirst, deep] = await Promise.all([
                applyPostRetrievalRanking({
                    query: input.query,
                    executedSearch: first.executedSearch,
                }),
                deepWork ??
                    deepFrom({
                        ...first.prepared,
                        searchParams: {
                            ...first.executedSearch.executedSearchParams,
                            compiledSearchPlan: undefined,
                        },
                    }),
            ])
            const initial =
                rankedFirst.results.length < requestedLimit &&
                firstTiming?.moreCandidates &&
                !narrowed
                    ? deep.ranked
                    : rankedFirst
            const initialSearch =
                initial === deep.ranked ? deep.search : first.executedSearch
            // The first page a fresh search shows now: its saved results.
            const firstPageIds = initialSearch.pageMembershipCheckApplied
                ? new Set(
                      (
                          await selectSavedLibraryPage({
                              deps: effectiveDeps,
                              userId,
                              candidateIds: initial.results.map(
                                  (result) => result.id,
                              ),
                              limit: requestedLimit,
                              resultContentIdsByResultId:
                                  rankedContentIdsByResultId(initial.results),
                              compact: true,
                          })
                      ).resultIds,
                  )
                : undefined
            return buildSessionPayload({
                input,
                prepared: first.prepared,
                listSearch: deep.search,
                ranked: deep.ranked,
                retrievalTiming: deep.timing,
                libraryChangeMarker: baseline,
                signature,
                firstPage: {
                    executedSearch: first.executedSearch,
                    results: firstPageIds
                        ? initial.results.filter((result) =>
                              firstPageIds.has(result.id),
                          )
                        : initial.results.slice(0, requestedLimit),
                },
            })
        }
        const promise = rebuild()
        const building = searchSessionStore.put(
            userId,
            key,
            { status: 'building', promise },
            input.searchSessionId,
        )
        try {
            const payload = await promise
            building.state = { status: 'ready', payload }
            rebuiltEntry = building
            searchSessionStore.resize(building)
            const output = await outputFromList({ entry: building, payload })
            if (output && writer.valid()) {
                reportSession('rebuilt')
                return {
                    ...output,
                    meta: {
                        ...output.meta,
                        searchSessionRebuilt: true,
                        searchSessionReused: false,
                    },
                }
            }
        } catch (error) {
            searchSessionStore.delete(building)
            effectiveDeps.services.backendSentry.captureException(error, {
                context: 'search:session-rebuild',
            })
            throw error
        }
    }
    let rebuildingBlock: MemorySearchSession | undefined
    const fresh = () =>
        executeFreshSearch(context, options, effectiveDeps, {
            rebuildingBlock,
            extendingSession,
            rebuilding,
            writer,
            baseline,
            searchSessionListExists,
            lookupMs: Date.now() - flowStartedAt,
        })
    if (
        rebuilding &&
        rerankSessionKey &&
        input.searchSessionId &&
        writer?.valid()
    ) {
        // Publish the requested handle before starting retrieval so concurrent
        // offsets within this block share its ranking and slice independently.
        const work = Promise.resolve().then(fresh)
        const promise = work.then(() => {
            if (rebuildingBlock?.state.status === 'ready')
                return rebuildingBlock.state.payload
            throw new Error('The rebuilt search block could not be retained')
        })
        rebuildingBlock = searchSessionStore.put(
            userId,
            rerankSessionKey,
            { status: 'building', promise },
            input.searchSessionId,
        )
        const building = rebuildingBlock
        void promise.catch((error: unknown) => {
            searchSessionStore.delete(building)
            effectiveDeps.services.backendSentry.captureException(error, {
                context: 'search:session-block-rebuild',
            })
        })
        return work
    }
    if (!extendingSession) {
        const output = await fresh()
        if (rebuiltEntry && writer?.valid()) {
            // The requested offset lies beyond the retained candidate pool.
            // Preserve the rebuilt handle while serving that page via retrieval.
            return {
                ...output,
                meta: {
                    ...output.meta,
                    searchSessionRebuilt: true,
                    searchSessionId: rebuiltEntry.id,
                    searchSessionExpiresAt: new Date(
                        rebuiltEntry.expiresAt,
                    ).toISOString(),
                },
            }
        }
        return output
    }
    const builds = extendingSession.entry.blockBuilds
    let pending = builds.get(candidateBlockStart)
    while (pending) {
        await pending
        const output = await outputFromRankedBlock(extendingSession)
        if (output && writer?.valid()) {
            reportSession('memory')
            return output
        }
        pending = builds.get(candidateBlockStart)
    }
    const work = fresh()
    const published = work.then(() => undefined)
    builds.set(candidateBlockStart, published)
    void published.catch(() => undefined)
    try {
        return await work
    } finally {
        if (builds.get(candidateBlockStart) === published)
            builds.delete(candidateBlockStart)
    }
}

async function executeFreshSearch(
    context: SearchFlowContext,
    options: SearchFlowOptions,
    effectiveDeps: FunctionHandlerDeps,
    session: {
        rebuildingBlock?: MemorySearchSession
        extendingSession?: SearchSessionRankedList
        rebuilding: boolean
        writer?: SessionWriter
        baseline?: string
        searchSessionListExists: boolean
        lookupMs: number
    },
): Promise<SearchContentRawOutput> {
    const { searchSessionStore } = effectiveDeps.searchWorkflow
    const {
        input,
        flowStartedAt,
        userId,
        requestedOffset,
        requestedLimit,
        searchMode,
        namedEntityIndexingEnabled,
        rerankWindow,
        shouldRerank,
        broadRerank,
        pageMembershipCheck,
        shouldUseLightweightRerankCandidates,
        candidateBlockStart,
        candidateBlockEnd,
        blockWidth,
        listener,
        searchSessionBaseInput,
        rerankSessionKey,
        key,
        signature,
    } = context
    const {
        extendingSession,
        rebuilding,
        writer,
        baseline,
        searchSessionListExists,
    } = session
    const preparationTimings = createSearchPreparationTimingsRecorder()
    const executionTimings = createSearchExecutionTimingsRecorder()
    let entry = extendingSession?.entry
    const includeSocialBacklinks =
        !!input.query?.trim() &&
        input.includeUserLibrary !== false &&
        !input.publicToken &&
        !options.isPublicSharedSearch &&
        !options.isDemoSearch &&
        !options.isTwitterBotPreview
    const compactCards = options.compactCards === true
    const searchInput: SearchContentInput = {
        ...input,
        offset: shouldRerank ? 0 : requestedOffset,
        limit: shouldRerank ? candidateBlockEnd : requestedLimit,
    }

    const firstPagePool =
        requestedLimit <= FIRST_PAGE_CANDIDATE_LIMIT
            ? FIRST_PAGE_CANDIDATE_LIMIT
            : SEARCH_SESSION_CANDIDATE_LIMIT
    const searchSessionList: {
        builtInRequest: boolean
        retrievalTiming?: SearchRetrievalTiming
    } = { builtInRequest: false }
    const resolveSearchSessionListSearch = async (
        candidate: PreparedSearchRequest,
    ) => {
        if (
            !searchSessionBaseInput ||
            searchSessionListExists ||
            requestedOffset !== 0 ||
            hasSearchSessionNarrowingFilters(input, searchSessionBaseInput) ||
            !canSearchReturnRankingOnly(candidate, effectiveDeps)
        ) {
            return undefined
        }
        const requestFilters = await prepareSearchSessionFilters({
            input,
            deps: effectiveDeps,
            userId,
        })
        if (
            hasQueryDerivedSearchFilters(
                candidate.searchParams.filters,
                requestFilters,
            )
        ) {
            return undefined
        }
        searchSessionList.builtInRequest = true
        return {
            prepared: {
                ...candidate,
                offset: 0,
                limit: firstPagePool,
                searchParams: {
                    ...candidate.searchParams,
                    offset: 0,
                    limit: firstPagePool,
                },
            },
            executionOptions: {
                includeExtraEntities: false,
                includeNotes: input.includeNotes,
                rankingOnly: true,
                rankingCandidateLimit: firstPagePool,
                pageMembershipCheck,
                onRetrievalTiming: (timing: SearchRetrievalTiming) => {
                    searchSessionList.retrievalTiming = timing
                },
                onExecutionTimings: executionTimings.record,
            },
        }
    }

    let prepared: PreparedSearchRequest
    let executedSearch: Awaited<ReturnType<typeof executePreparedSearch>>
    if (searchMode === 'lexical') {
        const preparationStartedAt = Date.now()
        prepared = await prepareLexicalSearchRequest(
            searchInput,
            effectiveDeps,
            userId,
            namedEntityIndexingEnabled,
        )
        preparationTimings.record({
            preparationMs: Date.now() - preparationStartedAt,
        })
        const listSearch = await resolveSearchSessionListSearch(prepared)
        if (listSearch) {
            prepared = listSearch.prepared
        }
        executedSearch = await executePreparedSearch(
            prepared,
            effectiveDeps,
            listSearch?.executionOptions ?? {
                includeExtraEntities: false,
                includeNotes: input.includeNotes,
                rankingOnly: shouldUseLightweightRerankCandidates,
                onExecutionTimings: executionTimings.record,
            },
        )
    } else {
        const gatedSearch = await prepareAndExecuteSearchWithRewriteGate({
            input: searchInput,
            deps: effectiveDeps,
            namedEntityIndexingEnabled,
            onPreparationTimings: preparationTimings.record,
            executionOptions: {
                includeExtraEntities: false,
                includeNotes: input.includeNotes,
                rankingOnly: shouldUseLightweightRerankCandidates,
                onExecutionTimings: executionTimings.record,
            },
            resolveFinalSearch: resolveSearchSessionListSearch,
        })
        prepared = gatedSearch.prepared
        executedSearch = gatedSearch.executedSearch
    }
    if (
        searchSessionList.builtInRequest &&
        !executedSearch.rankingOnlyApplied
    ) {
        throw new Error('The search session list search returned no ranking')
    }
    let rankedSearch = await applyPostRetrievalRanking({
        query: input.query,
        sortBy: input.sortBy,
        executedSearch,
    })
    let deferDeepList =
        searchSessionList.builtInRequest &&
        firstPagePool < SEARCH_SESSION_CANDIDATE_LIMIT &&
        (searchSessionList.retrievalTiming?.moreCandidates === true ||
            (searchSessionList.retrievalTiming?.results ?? 0) >= firstPagePool)
    if (deferDeepList && rankedSearch.results.length < requestedLimit) {
        executedSearch = await executePreparedSearch(
            {
                ...prepared,
                limit: SEARCH_SESSION_CANDIDATE_LIMIT,
                searchParams: {
                    ...executedSearch.executedSearchParams,
                    compiledSearchPlan: undefined,
                    limit: SEARCH_SESSION_CANDIDATE_LIMIT,
                },
            },
            effectiveDeps,
            {
                rankingOnly: true,
                rankingCandidateLimit: SEARCH_SESSION_CANDIDATE_LIMIT,
                pageMembershipCheck,
                includeExtraEntities: false,
                includeNotes: input.includeNotes,
                onRetrievalTiming: (timing) => {
                    searchSessionList.retrievalTiming = timing
                },
                onExecutionTimings: executionTimings.record,
            },
        )
        rankedSearch = await applyPostRetrievalRanking({
            query: input.query,
            sortBy: input.sortBy,
            executedSearch,
        })
        deferDeepList = false
    }
    const deepCandidateOrder = new Map(
        executedSearch.results.map((result, index) => [result.id, index]),
    )
    const shouldPageRankedResults = shouldRerank
    // Preserve candidate-pool admission order until the Deep reranker. Sorting
    // mixed retrieval scores here would crowd out semantic candidates again
    // and move already-seen results into later blocks as the pool grows.
    const baseResults = (
        broadRerank
            ? [...rankedSearch.results].sort(
                  (left, right) =>
                      (deepCandidateOrder.get(left.id) ?? Infinity) -
                      (deepCandidateOrder.get(right.id) ?? Infinity),
              )
            : rankedSearch.results
    ) as SearchResultEntity[]
    const resultContentIdsByResultId = rankedContentIdsByResultId(baseResults)
    const resultTypesByResultId = executedSearch.rankingOnlyApplied
        ? Object.fromEntries(
              baseResults.map((result) => {
                  if (!isPersistedContentEntityType(result.type)) {
                      throw new Error(
                          `Ranking-only search returned unsupported result type ${result.type}`,
                      )
                  }
                  return [result.id, result.type]
              }),
          )
        : {}
    const admittedIds = extendingSession
        ? new Set([
              ...(extendingSession.payload.earlierCandidateIds ?? []),
              ...[
                  extendingSession.payload,
                  ...Object.values(
                      extendingSession.payload.followingBlocks ?? {},
                  ),
              ].flatMap((block) => block.rerankedBlock?.candidateIds ?? []),
          ])
        : undefined
    const savedLibraryPageStartedAt = Date.now()
    const savedLibraryPage = executedSearch.pageMembershipCheckApplied
        ? await selectSavedLibraryPage({
              deps: effectiveDeps,
              userId,
              candidateIds: baseResults
                  .slice(candidateBlockStart)
                  .map((result) => result.id),
              limit: blockWidth,
              resultContentIdsByResultId,
              compact: usesCompactPageEntities(
                  compactCards &&
                      input.includeChunkContext === true &&
                      !shouldRerank,
                  prepared.projection,
              ),
          })
        : undefined
    const savedLibraryPageMs = Date.now() - savedLibraryPageStartedAt
    const savedLibraryPageIds = savedLibraryPage
        ? new Set(savedLibraryPage.resultIds)
        : undefined
    const basePagedResults = savedLibraryPageIds
        ? baseResults.filter((result) => savedLibraryPageIds.has(result.id))
        : admittedIds
          ? baseResults
                .filter((result) => !admittedIds.has(result.id))
                .slice(0, blockWidth)
          : shouldPageRankedResults || searchSessionList.builtInRequest
            ? baseResults.slice(candidateBlockStart, candidateBlockEnd)
            : baseResults
    let hydratedPageSearch: SearchExecutionResult = executedSearch
    let hydratedBasePagedResults = basePagedResults
    const shouldDeferPageHydration =
        shouldUseLightweightRerankCandidates &&
        executedSearch.rankingOnlyApplied
    // The membership check is the page's saved-entity lookup.
    let pageHydrationMs = savedLibraryPageMs
    type PreloadedChunkMatchContexts = {
        contextsByResultId: SearchChunkMatchContextsByResultId
        requestedMatchKeys: Set<string>
        failed: boolean
        durationMs: number
    }
    let preloadedChunkMatchContexts: PreloadedChunkMatchContexts | undefined
    let preloadedChunkMatchContextsTracked:
        | TrackedPromise<PreloadedChunkMatchContexts | undefined>
        | undefined
    const preloadChunkMatchContextsForResultIds = async (params: {
        resultIds: string[]
        existingContextsByResultId?: SearchChunkMatchContextsByResultId
    }): Promise<PreloadedChunkMatchContexts | undefined> => {
        if (
            input.includeChunkContext !== true ||
            params.resultIds.length === 0
        ) {
            return undefined
        }
        const targetResultIds = new Set(params.resultIds)
        const existingMatchKeys = new Set(
            Object.entries(params.existingContextsByResultId ?? {})
                .filter(([resultId]) => targetResultIds.has(resultId))
                .flatMap(([resultId, contexts]) =>
                    (contexts ?? []).map(
                        (context) =>
                            `${resultId}:${context.matchedSourceContentId}`,
                    ),
                ),
        )
        const matchesToLoad = executedSearch.chunkMatches.filter(
            (match) =>
                targetResultIds.has(match.resultId) &&
                !existingMatchKeys.has(
                    `${match.resultId}:${match.sourceContentEntityId}`,
                ),
        )
        if (matchesToLoad.length === 0) {
            return undefined
        }
        const requestedMatchKeys = new Set(
            matchesToLoad.map(
                (match) => `${match.resultId}:${match.sourceContentEntityId}`,
            ),
        )
        const chunkContextStartedAt = Date.now()
        try {
            const contextsByResultId =
                await effectiveDeps.storage.pageInteractions.getSearchChunkMatchContexts(
                    {
                        matches: matchesToLoad,
                        neighborRadius: 0,
                    },
                )
            return {
                contextsByResultId,
                requestedMatchKeys,
                failed: false,
                durationMs: Date.now() - chunkContextStartedAt,
            }
        } catch (error) {
            effectiveDeps.services.logger.error(
                'Failed to load search chunk contexts',
                { error },
            )
            effectiveDeps.services?.backendSentry?.captureException(error, {
                context: 'search:preload-chunk-contexts',
            })
            return {
                contextsByResultId: {},
                requestedMatchKeys,
                failed: true,
                durationMs: Date.now() - chunkContextStartedAt,
            }
        }
    }
    if (executedSearch.rankingOnlyApplied && basePagedResults.length > 0) {
        if (
            Object.keys(resultContentIdsByResultId).length !==
            baseResults.length
        ) {
            throw new Error(
                'Ranking-only search returned a candidate without a content ID',
            )
        }
    }
    if (
        executedSearch.rankingOnlyApplied &&
        basePagedResults.length > 0 &&
        !shouldDeferPageHydration
    ) {
        const hydrateBasePagePromise = (async () => {
            const pageHydrationStartedAt = Date.now()
            const hydrated = await hydrateRankedSearchPage({
                includeSocialBacklinks,
                deps: effectiveDeps,
                userId,
                compactCards:
                    compactCards &&
                    input.includeChunkContext === true &&
                    !shouldRerank,
                resultIds: basePagedResults.map((result) => result.id),
                resultContentIdsByResultId,
                resultTypesByResultId,
                retrievalMode: executedSearch.retrievalDebug.retrievalMode,
                projection: prepared.projection,
                searchParams: executedSearch.executedSearchParams,
                includeNotes: input.includeNotes,
                chunkMatches: executedSearch.chunkMatches,
                savedLibraryEntities: savedLibraryPage?.entities,
            })
            pageHydrationMs += Date.now() - pageHydrationStartedAt
            return hydrated
        })()
        const preloadTracked = !shouldRerank
            ? trackPromiseSettlement(
                  preloadChunkMatchContextsForResultIds({
                      resultIds: basePagedResults
                          .slice(0, requestedLimit)
                          .map((result) => result.id),
                  }),
              )
            : undefined
        if (options?.onDeferredChunkContexts) {
            const hydratedResult = await hydrateBasePagePromise
            hydratedPageSearch = hydratedResult
            hydratedBasePagedResults = hydratedResult.results
            preloadedChunkMatchContextsTracked = preloadTracked
        } else {
            const [hydratedResult, loadedPreloadedChunkContexts] =
                await Promise.all([
                    hydrateBasePagePromise,
                    preloadTracked
                        ? preloadTracked.promise
                        : Promise.resolve(undefined),
                ])
            hydratedPageSearch = hydratedResult
            hydratedBasePagedResults = hydratedResult.results
            preloadedChunkMatchContexts = loadedPreloadedChunkContexts
        }
    }
    const rerankStartedAt = Date.now()
    // Ranking read no text. The reranker reads each candidate's matched title
    // and first matched text, fetched now for only the candidates it reads.
    const rerankEvidence = shouldDeferPageHydration
        ? await loadRankingEvidence({
              deps: effectiveDeps,
              resultIds: hydratedBasePagedResults
                  .slice(0, rerankWindow)
                  .map((result) => result.id),
              matchedChunksByResultId:
                  executedSearch.rankingMatchedChunksByResultId ?? {},
          })
        : undefined
    const rerankedPage = await rerankSearchResultPage({
        deps: effectiveDeps,
        query: input.query,
        shouldRerank,
        rerankWindow,
        rerankProfile: input.rerankProfile,
        results: rerankEvidence
            ? hydratedBasePagedResults.map((result) => {
                  const title = rerankEvidence.titleByResultId[result.id]
                  return title ? { ...result, title } : result
              })
            : hydratedBasePagedResults,
        chunkMatches: hydratedPageSearch.chunkMatches,
        candidateTextByResultId: rerankEvidence?.textByResultId,
        resultScores: executedSearch.retrievalDebug.resultScores,
        retrievalQuery: executedSearch.executedSearchParams,
    })
    const rerankDurationMs = Date.now() - rerankStartedAt
    const rerankMs =
        rerankedPage.rerankApplied || rerankedPage.qualityDegraded
            ? rerankDurationMs
            : undefined
    if (executedSearch.retrievalDebug.timings) {
        executedSearch.retrievalDebug.timings.rerankMs = rerankDurationMs
    }
    const pageOffsetInBlock = requestedOffset - candidateBlockStart
    let pagedResults = broadRerank
        ? rerankedPage.results.slice(
              pageOffsetInBlock,
              pageOffsetInBlock + requestedLimit,
          )
        : rerankedPage.results.slice(0, requestedLimit)
    if (shouldDeferPageHydration && pagedResults.length > 0) {
        const winningResultIds = pagedResults.map((result) => result.id)
        const hydrateWinningPagePromise = (async () => {
            const pageHydrationStartedAt = Date.now()
            const hydrated = await hydrateRankedSearchPage({
                includeSocialBacklinks,
                deps: effectiveDeps,
                userId,
                compactCards:
                    compactCards && input.includeChunkContext === true,
                resultIds: winningResultIds,
                resultContentIdsByResultId,
                resultTypesByResultId,
                retrievalMode: executedSearch.retrievalDebug.retrievalMode,
                projection: prepared.projection,
                searchParams: executedSearch.executedSearchParams,
                includeNotes: input.includeNotes,
                chunkMatches: executedSearch.chunkMatches,
            })
            pageHydrationMs += Date.now() - pageHydrationStartedAt
            return hydrated
        })()
        const preloadTracked = trackPromiseSettlement(
            preloadChunkMatchContextsForResultIds({
                resultIds: winningResultIds,
                existingContextsByResultId:
                    rerankedPage.chunkMatchContextsByResultId,
            }),
        )
        if (options?.onDeferredChunkContexts) {
            const hydratedResult = await hydrateWinningPagePromise
            hydratedPageSearch = hydratedResult
            pagedResults = hydratedResult.results
            preloadedChunkMatchContextsTracked = preloadTracked
        } else {
            const [hydratedResult, loadedPreloadedChunkContexts] =
                await Promise.all([
                    hydrateWinningPagePromise,
                    preloadTracked.promise,
                ])
            hydratedPageSearch = hydratedResult
            pagedResults = hydratedResult.results
            preloadedChunkMatchContexts = loadedPreloadedChunkContexts
        }
    }
    if (executedSearch.retrievalDebug.timings) {
        executedSearch.retrievalDebug.timings.pageHydrationMs = pageHydrationMs
    }
    const consumedBlock =
        broadRerank &&
        pageOffsetInBlock + requestedLimit >= rerankedPage.results.length
    const nextCandidateOffset = consumedBlock
        ? candidateBlockStart + basePagedResults.length
        : requestedOffset + Math.min(requestedLimit, basePagedResults.length)
    const rerankApplied = rerankedPage.rerankApplied
    const searchQualityWarning: SearchQualityWarning | undefined =
        executedSearch.searchQualityWarning ??
        (rerankedPage.qualityDegraded ? 'search_quality_degraded' : undefined)
    let rerankSessionMeta:
        | Pick<
              SearchContentRawOutput['meta'],
              'searchSessionId' | 'searchSessionExpiresAt'
          >
        | undefined
    let rerankSessionPayload: SearchSessionSnapshotPayloadV2 | undefined
    if (
        rerankSessionKey &&
        writer &&
        writer.valid() &&
        !searchQualityWarning &&
        !rerankedPage.qualityDegraded
    ) {
        const candidateIds = basePagedResults.map((result) => result.id)
        const candidates = new Set(candidateIds)
        const payload: SearchSessionSnapshotPayloadV2 = {
            version: SEARCH_SESSION_PAYLOAD_V2,
            rankingDependsOnTags: context.rankingDependsOnTags,
            libraryChangeMarker:
                extendingSession?.payload.libraryChangeMarker ?? baseline,
            baseResultIds: rerankedPage.results.map((result) => result.id),
            retrievalDebug: input.debugSearchRetrieval
                ? executedSearch.retrievalDebug
                : undefined,
            rerankedBlock: {
                start: candidateBlockStart,
                candidateIds,
                rerankApplied,
            },
            resultContentIdsByResultId: Object.fromEntries(
                basePagedResults.map((result) => [
                    result.id,
                    resultContentIdsByResultId[result.id] ?? result.id,
                ]),
            ),
            resultTypesByResultId: Object.fromEntries(
                basePagedResults.map((result) => {
                    if (!isPersistedContentEntityType(result.type))
                        throw new Error(
                            `Unsupported ranked result type ${result.type}`,
                        )
                    return [result.id, result.type]
                }),
            ),
            resultScores: [],
            chunkMatches: executedSearch.chunkMatches.filter((match) =>
                candidates.has(match.resultId),
            ),
            hydration: {
                retrievalMode: executedSearch.retrievalDebug.retrievalMode,
                projection: prepared.projection,
                searchParams: executedSearch.executedSearchParams,
                includeNotes: input.includeNotes,
            },
            searchRewriteStatus: executedSearch.searchRewriteStatus,
            searchRewriteWarning: executedSearch.searchRewriteWarning,
            searchQualityWarning,
        }
        if (extendingSession) {
            const root = extendingSession.payload
            ;(root.followingBlocks ??= {})[candidateBlockStart] = payload
            root.nextBlockStart = candidateBlockEnd
            entry = extendingSession.entry
            searchSessionStore.resize(entry)
        } else if (writer.valid()) {
            payload.nextBlockStart = candidateBlockEnd
            if (candidateBlockStart)
                payload.earlierCandidateIds = baseResults
                    .slice(0, candidateBlockStart)
                    .map((result) => result.id)
            if (session.rebuildingBlock) {
                entry = session.rebuildingBlock
                entry.state = { status: 'ready', payload }
                searchSessionStore.resize(entry)
            } else {
                entry = searchSessionStore.put(userId, rerankSessionKey, {
                    status: 'ready',
                    payload,
                })
            }
        }
        if (entry) {
            rerankSessionMeta = {
                searchSessionId: entry.id,
                searchSessionExpiresAt: new Date(entry.expiresAt).toISOString(),
            }
            rerankSessionPayload = payload
        }
    }
    const rerankChunkMatchContextsByResultId =
        rerankedPage.chunkMatchContextsByResultId
    const pagedResultIds = new Set(pagedResults.map((result) => result.id))
    const referencesByResultId: ReferencesByResultId = Object.fromEntries(
        Object.entries(hydratedPageSearch.referencesByContentEntityId).map(
            ([contentEntityId, references]) => [
                contentEntityId,
                {
                    contentEntityIds: references.contentEntityIds,
                    tagIds: references.tagIds,
                },
            ],
        ),
    )
    // Single-page searches can already have hydrated entities. Restrict
    // expansion to the visible page, including after reranking.
    const targets = new Map<string, string>()
    pagedResults = pagedResults.map((entity) => {
        const contentId = getContentEntityValue(entity, 'contentId')
        return collectSocialTarget(
            entity,
            targets,
            typeof contentId === 'string' ? contentId : entity.id,
            entity.id,
        )
    })
    const backlinks =
        includeSocialBacklinks && targets.size
            ? effectiveDeps.storage.search.getSocialBacklinks(
                  userId,
                  targets,
                  prepared.projection,
              )
            : undefined
    const responseReferencedEntities = stripTranscriptPayloadsFromResults(
        hydratedPageSearch.referencedEntities,
    )

    const pagedChunkMatches = hydratedPageSearch.chunkMatches.filter((match) =>
        pagedResultIds.has(match.resultId),
    )
    let chunkMatchContextsByResultId: SearchChunkMatchContextsByResultId = {}
    let chunkContextsByResultId: SearchContentRawOutput['chunkContextsByResultId'] =
        {}

    const chunkContextStartedAt = Date.now()
    let deferredPageChunks: Promise<DeferredSearchChunkContexts> | undefined
    if (input.includeChunkContext === true && pagedChunkMatches.length > 0) {
        const rerankContextsForPage: SearchChunkMatchContextsByResultId =
            Object.fromEntries(
                Object.entries(rerankChunkMatchContextsByResultId).filter(
                    ([resultId]) => pagedResultIds.has(resultId),
                ),
            )
        const pagedChunkMatchKeys = new Set(
            pagedChunkMatches.map(
                (match) => `${match.resultId}:${match.sourceContentEntityId}`,
            ),
        )
        const mergePreloadedChunkContexts = (
            preloaded: PreloadedChunkMatchContexts | undefined,
        ) => {
            const mergedContexts: SearchChunkMatchContextsByResultId =
                Object.fromEntries(
                    Object.entries(rerankContextsForPage).map(
                        ([resultId, contexts]) => [
                            resultId,
                            contexts ? [...contexts] : undefined,
                        ],
                    ),
                )
            const changedResultIds = new Set<string>()
            const existingMatchKeys = new Set(
                Object.entries(mergedContexts).flatMap(([resultId, contexts]) =>
                    (contexts ?? []).map(
                        (context) =>
                            `${resultId}:${context.matchedSourceContentId}`,
                    ),
                ),
            )
            if (preloaded) {
                for (const [resultId, contexts] of Object.entries(
                    preloaded.contextsByResultId,
                )) {
                    if (!pagedResultIds.has(resultId) || !contexts?.length) {
                        continue
                    }
                    const relevantContexts = contexts.filter((context) => {
                        const matchKey = `${resultId}:${context.matchedSourceContentId}`
                        return (
                            pagedChunkMatchKeys.has(matchKey) &&
                            !existingMatchKeys.has(matchKey)
                        )
                    })
                    if (relevantContexts.length === 0) {
                        continue
                    }
                    mergedContexts[resultId] = [
                        ...(mergedContexts[resultId] ?? []),
                        ...relevantContexts,
                    ]
                    changedResultIds.add(resultId)
                    for (const context of relevantContexts) {
                        existingMatchKeys.add(
                            `${resultId}:${context.matchedSourceContentId}`,
                        )
                    }
                }
            }
            const missingPagedChunkMatches = pagedChunkMatches.filter(
                (match) => {
                    const matchKey = `${match.resultId}:${match.sourceContentEntityId}`
                    return (
                        !existingMatchKeys.has(matchKey) &&
                        !preloaded?.requestedMatchKeys.has(matchKey)
                    )
                },
            )
            return {
                mergedContexts,
                changedResultIds,
                missingPagedChunkMatches,
            }
        }
        const initialMerge = mergePreloadedChunkContexts(undefined)
        if (initialMerge.missingPagedChunkMatches.length === 0) {
            chunkMatchContextsByResultId = rerankContextsForPage
            chunkContextsByResultId = getPrimaryChunkContextsByResultId(
                chunkMatchContextsByResultId,
            )
        } else if (options?.onDeferredChunkContexts) {
            const settledPreload =
                preloadedChunkMatchContextsTracked?.getSettled()
            let resolvedInline = false
            if (settledPreload?.settled === true) {
                if (settledPreload.value?.failed) {
                    chunkMatchContextsByResultId = rerankContextsForPage
                    chunkContextsByResultId = getPrimaryChunkContextsByResultId(
                        chunkMatchContextsByResultId,
                    )
                    resolvedInline = true
                } else if (settledPreload.value != null) {
                    const merged = mergePreloadedChunkContexts(
                        settledPreload.value,
                    )
                    if (merged.missingPagedChunkMatches.length === 0) {
                        chunkMatchContextsByResultId = merged.mergedContexts
                        chunkContextsByResultId =
                            getPrimaryChunkContextsByResultId(
                                chunkMatchContextsByResultId,
                            )
                        resolvedInline = true
                    }
                }
                if (resolvedInline && executedSearch.retrievalDebug.timings) {
                    executedSearch.retrievalDebug.timings.chunkContextMs =
                        (settledPreload.value?.durationMs ?? 0) +
                        (Date.now() - chunkContextStartedAt)
                }
            }
            if (!resolvedInline) {
                chunkMatchContextsByResultId = rerankContextsForPage
                chunkContextsByResultId = getPrimaryChunkContextsByResultId(
                    chunkMatchContextsByResultId,
                )
                const deferredChunkContextsPromise =
                    (async (): Promise<DeferredSearchChunkContexts> => {
                        const deferredStartedAt = Date.now()
                        try {
                            const resolvedPreloaded =
                                preloadedChunkMatchContextsTracked
                                    ? await preloadedChunkMatchContextsTracked.promise
                                    : undefined
                            if (resolvedPreloaded?.failed) {
                                if (executedSearch.retrievalDebug.timings) {
                                    executedSearch.retrievalDebug.timings.chunkContextMs =
                                        resolvedPreloaded.durationMs +
                                        (Date.now() - deferredStartedAt)
                                    executedSearch.retrievalDebug.timings.totalMs =
                                        Date.now() - flowStartedAt
                                }
                                return {
                                    chunkContextsByResultId: {},
                                    chunkMatchContextsByResultId: {},
                                }
                            }
                            const merged =
                                mergePreloadedChunkContexts(resolvedPreloaded)
                            if (merged.missingPagedChunkMatches.length > 0) {
                                const loadedMissingChunkMatchContexts =
                                    await effectiveDeps.storage.pageInteractions.getSearchChunkMatchContexts(
                                        {
                                            matches:
                                                merged.missingPagedChunkMatches,
                                            neighborRadius: 0,
                                        },
                                    )
                                for (const [
                                    resultId,
                                    contexts,
                                ] of Object.entries(
                                    loadedMissingChunkMatchContexts,
                                )) {
                                    if (!contexts || contexts.length === 0) {
                                        continue
                                    }
                                    merged.mergedContexts[resultId] = [
                                        ...(merged.mergedContexts[resultId] ??
                                            []),
                                        ...contexts,
                                    ]
                                    merged.changedResultIds.add(resultId)
                                }
                            }
                            const deltaChunkMatchContextsByResultId: SearchChunkMatchContextsByResultId =
                                Object.fromEntries(
                                    [...merged.changedResultIds].flatMap(
                                        (resultId) => {
                                            const contexts =
                                                merged.mergedContexts[resultId]
                                            return contexts?.length
                                                ? [[resultId, contexts]]
                                                : []
                                        },
                                    ),
                                )
                            if (executedSearch.retrievalDebug.timings) {
                                executedSearch.retrievalDebug.timings.chunkContextMs =
                                    (resolvedPreloaded?.durationMs ?? 0) +
                                    (Date.now() - deferredStartedAt)
                                executedSearch.retrievalDebug.timings.totalMs =
                                    Date.now() - flowStartedAt
                            }
                            return {
                                chunkMatchContextsByResultId:
                                    deltaChunkMatchContextsByResultId,
                                chunkContextsByResultId:
                                    getPrimaryChunkContextsByResultId(
                                        deltaChunkMatchContextsByResultId,
                                    ),
                            }
                        } catch (error) {
                            effectiveDeps.services.logger.error(
                                'Failed to load search chunk contexts',
                                { error },
                            )
                            effectiveDeps.services?.backendSentry?.captureException(
                                error,
                                {
                                    context: 'search:deferred-chunk-contexts',
                                },
                            )
                            return {
                                chunkContextsByResultId: {},
                                chunkMatchContextsByResultId: {},
                            }
                        }
                    })()
                deferredPageChunks = deferredChunkContextsPromise
                options.onDeferredChunkContexts(deferredChunkContextsPromise)
            }
        } else {
            try {
                chunkMatchContextsByResultId = rerankContextsForPage
                if (!preloadedChunkMatchContexts?.failed) {
                    const merged = mergePreloadedChunkContexts(
                        preloadedChunkMatchContexts,
                    )
                    chunkMatchContextsByResultId = merged.mergedContexts
                    const loadedMissingChunkMatchContexts =
                        merged.missingPagedChunkMatches.length > 0
                            ? await effectiveDeps.storage.pageInteractions.getSearchChunkMatchContexts(
                                  {
                                      matches: merged.missingPagedChunkMatches,
                                      neighborRadius: 0,
                                  },
                              )
                            : {}
                    for (const [resultId, contexts] of Object.entries(
                        loadedMissingChunkMatchContexts,
                    )) {
                        if (!contexts || contexts.length === 0) {
                            continue
                        }
                        chunkMatchContextsByResultId[resultId] = [
                            ...(chunkMatchContextsByResultId[resultId] ?? []),
                            ...contexts,
                        ]
                    }
                    chunkContextsByResultId = getPrimaryChunkContextsByResultId(
                        chunkMatchContextsByResultId,
                    )
                }
            } catch (error) {
                effectiveDeps.services.logger.error(
                    'Failed to load search chunk contexts',
                    { error },
                )
            }
        }
    }
    if (
        executedSearch.retrievalDebug.timings &&
        !deferredPageChunks &&
        executedSearch.retrievalDebug.timings.chunkContextMs == null
    ) {
        executedSearch.retrievalDebug.timings.chunkContextMs =
            (preloadedChunkMatchContexts?.durationMs ?? 0) +
            (Date.now() - chunkContextStartedAt)
    }
    if (backlinks) {
        const related = await backlinks
        const seen = new Set(
            responseReferencedEntities.map((entity) => entity.id),
        )
        for (const entity of related.referencedEntities) {
            if (!seen.has(entity.id)) responseReferencedEntities.push(entity)
        }
        for (const [resultId, refs] of Object.entries(
            related.referencesByContentEntityId,
        )) {
            const previous = referencesByResultId[resultId]
            referencesByResultId[resultId] = {
                contentEntityIds: mergeContentEntityReferences(
                    previous?.contentEntityIds.map((ref) =>
                        typeof ref === 'string' ? { id: ref } : ref,
                    ),
                    refs.contentEntityIds,
                ),
                tagIds: previous?.tagIds ?? [],
            }
        }
    }
    const responseAssemblyStartedAt = Date.now()
    const pageReadyOutput: SearchContentRawOutput = {
        results: stripTranscriptPayloadsFromResults(
            pagedResults,
        ) as SearchResultEntity[],
        extraEntities: stripTranscriptPayloadsFromResults(
            hydratedPageSearch.extraEntities,
        ),
        referencesByResultId,
        referencedEntities: responseReferencedEntities,
        referencedTags: hydratedPageSearch.referencedTags,
        chunkContextsByResultId,
        chunkMatchContextsByResultId,
        rerankQualityDegraded: rerankedPage.qualityDegraded,
        meta: {
            offset: requestedOffset,
            limit: requestedLimit,
            returnedCount: pagedResults.length,
            hasMore: false,
            searchSessionReused: false,
            baseResultIds: basePagedResults
                .slice(pageOffsetInBlock, pageOffsetInBlock + requestedLimit)
                .map((result) => result.id),
            searchRewriteStatus: executedSearch.searchRewriteStatus,
            searchRewriteWarning: executedSearch.searchRewriteWarning,
            searchQualityWarning,
            rerankApplied,
            remainingUsageBalance: EMPTY_SEARCH_REMAINING_USAGE_BALANCE,
            usageMicrosCharged: 0,
            ...(input.debugSearchRetrieval === true
                ? { retrievalDebug: executedSearch.retrievalDebug }
                : {}),
        },
    }
    if (executedSearch.retrievalDebug.timings) {
        executedSearch.retrievalDebug.timings.responseAssemblyMs =
            Date.now() - responseAssemblyStartedAt
        executedSearch.retrievalDebug.timings.pageReadyMs =
            Date.now() - flowStartedAt
        executedSearch.retrievalDebug.timings.totalMs =
            Date.now() - flowStartedAt
    }
    options?.onServerTimings?.({
        ...preparationTimings.read(),
        ...executionTimings.read(),
        sessionSource: rebuilding ? 'rebuilt' : 'none',
        sessionMs: rebuilding ? Date.now() - flowStartedAt : session.lookupMs,
        namedEntityMs: prepared.searchParams.namedEntityResolution?.durationMs,
        rerankMs,
        // Only ranking-only results are loaded after retrieval.
        hydrationMs: executedSearch.rankingOnlyApplied
            ? pageHydrationMs
            : undefined,
    })
    let listSession: MemorySearchSession | undefined
    const prewarm = (
        entry: MemorySearchSession,
        payload: SearchSessionSnapshotPayloadV2,
        ids: string[],
        onBuild: SearchFlowOptions['onSearchSessionBuild'],
    ) => {
        if (payload.pageMembershipCheck) return
        scheduleNextPage({
            includeSocialBacklinks,
            entry,
            payload,
            deps: effectiveDeps,
            userId,
            projection: resolveRequestedSearchProjection(input),
            resultIds: ids,
            includeChunkContext: input.includeChunkContext === true,
            compactCards,
            onBuild,
        })
    }
    if (
        key &&
        searchSessionBaseInput &&
        writer &&
        !searchSessionListExists &&
        requestedOffset === 0 &&
        (pagedResults.length || searchSessionList.builtInRequest)
    ) {
        const libraryChangeMarker = baseline
        const baseInput = searchSessionBaseInput
        if (
            writer.valid() &&
            searchSessionList.builtInRequest &&
            !deferDeepList
        ) {
            const payload = buildSessionPayload({
                input,
                prepared,
                listSearch: executedSearch,
                ranked: rankedSearch,
                retrievalTiming: searchSessionList.retrievalTiming,
                libraryChangeMarker,
                signature,
                // Skipped candidates stay in the list: later pages continue
                // after the shown page.
                ...(savedLibraryPage
                    ? { firstPage: { executedSearch, results: pagedResults } }
                    : {}),
            })
            listSession = searchSessionStore.put(userId, key, {
                status: 'ready',
                payload,
            })
            prewarm(
                listSession,
                payload,
                payload.baseResultIds.slice(requestedLimit, requestedLimit * 2),
                options.onSearchSessionBuild,
            )
        } else if (
            writer.valid() &&
            canSearchReturnRankingOnly(prepared, effectiveDeps) &&
            (deferDeepList ||
                !hasQueryDerivedSearchFilters(
                    executedSearch.executedSearchParams.filters,
                    await prepareSearchSessionFilters({
                        input,
                        deps: effectiveDeps,
                        userId,
                    }),
                ))
        ) {
            // Publish the promise now; the stream starts its work after closing.
            let resolve!: (payload: SearchSessionSnapshotPayloadV2) => void
            let reject!: (error: unknown) => void
            const promise = new Promise<SearchSessionSnapshotPayloadV2>(
                (ok, fail) => {
                    resolve = ok
                    reject = fail
                },
            )
            void promise.catch(() => undefined)
            if (writer.valid()) {
                const building = searchSessionStore.put(userId, key, {
                    status: 'building',
                    promise,
                })
                listSession = building
                const listBuild = searchSessionStore.beginListBuild(userId, key)
                const build = async () => {
                    try {
                        const filters = deferDeepList
                            ? executedSearch.executedSearchParams.filters
                            : await prepareSearchSessionFilters({
                                  input: baseInput,
                                  deps: effectiveDeps,
                                  userId,
                              })
                        const deep = await executeSessionPool(
                            {
                                ...prepared,
                                searchParams: {
                                    ...executedSearch.executedSearchParams,
                                    compiledSearchPlan: undefined,
                                    filters,
                                },
                            },
                            {
                                ...effectiveDeps,
                                request: new Request(
                                    effectiveDeps.request.url,
                                    {
                                        method: effectiveDeps.request.method,
                                        headers: effectiveDeps.request.headers,
                                        signal: listBuild.signal,
                                    },
                                ),
                            },
                            input,
                            SEARCH_SESSION_CANDIDATE_LIMIT,
                            pageMembershipCheck,
                        )
                        listBuild.finish()
                        const payload = buildSessionPayload({
                            input,
                            prepared,
                            listSearch: deep.search,
                            ranked: deep.ranked,
                            retrievalTiming: deep.timing,
                            libraryChangeMarker,
                            signature,
                            firstPage: {
                                executedSearch,
                                results: pagedResults,
                            },
                        })
                        building.state = { status: 'ready', payload }
                        searchSessionStore.resize(building)
                        resolve(payload)
                        const view = await sessionView({
                            input,
                            baseInput,
                            deps: effectiveDeps,
                            userId,
                            session: { entry: building, payload },
                            signature,
                            memoize: listener.isHealthy(),
                        })
                        let warming: Promise<void> | undefined
                        prewarm(
                            building,
                            payload,
                            view.ids.slice(
                                pagedResults.length,
                                pagedResults.length + requestedLimit,
                            ),
                            (task) => {
                                warming = task()
                            },
                        )
                        await warming
                    } catch (error) {
                        searchSessionStore.delete(building)
                        // A cancelled build was replaced by another query.
                        if (!listBuild.signal.aborted)
                            effectiveDeps.services.backendSentry.captureException(
                                error,
                                { context: 'search:session-list-build' },
                            )
                        reject(error)
                    } finally {
                        listBuild.finish()
                    }
                }
                if (options.onSearchSessionBuild)
                    options.onSearchSessionBuild(build)
                else {
                    const task = build()
                    effectiveDeps.services.edgeRuntime.getWaitUntil()?.(task)
                }
            }
        }
    } else if (entry && rerankSessionPayload) {
        const nextOffset = pageOffsetInBlock + requestedLimit
        prewarm(
            entry,
            rerankSessionPayload,
            rerankSessionPayload.baseResultIds.slice(
                nextOffset,
                nextOffset + requestedLimit,
            ),
            options.onSearchSessionBuild,
        )
    }
    const pageSession = listSession ?? entry
    if (pageSession && writer?.valid() && !savedLibraryPage) {
        const projection = resolveRequestedSearchProjection(input)
        const ids = pageReadyOutput.results.map((result) => result.id)
        const key = sessionPageKey(
            rerankSessionPayload?.rerankedBlock?.start,
            ids,
            input.includeChunkContext === true,
            compactCards,
            projection,
        )
        const compact = <T extends ContentEntity>(entity: T) =>
            compactCards && !projection.includeFields?.length
                ? compactCachedSessionEntity(entity)
                : entity
        const page: HydratedPageEntry = {
            resultIds: ids,
            projection,
            includeNotes: input.includeNotes,
            includeChunkContext: input.includeChunkContext === true,
            results: pageReadyOutput.results.map(compact),
            extraEntities: pageReadyOutput.extraEntities.map(compact),
            referencedEntities: pageReadyOutput.referencedEntities.map(compact),
            referencesByResultId: pageReadyOutput.referencesByResultId,
            referencedTags: pageReadyOutput.referencedTags,
            chunkMatchContextsByResultId:
                pageReadyOutput.chunkMatchContextsByResultId,
        }
        const completePage = deferredPageChunks
            ? deferredPageChunks.then((chunks) => ({
                  ...page,
                  chunkMatchContextsByResultId: {
                      ...page.chunkMatchContextsByResultId,
                      ...chunks.chunkMatchContextsByResultId,
                  },
              }))
            : page
        searchSessionStore.setPage(pageSession, key, completePage)
    }
    return {
        ...pageReadyOutput,
        meta: {
            ...pageReadyOutput.meta,
            ...resolveInitialSearchPaginationMeta({
                shouldPageRankedResults,
                shouldCreateSearchSession: false,
                sessionPersistenceFailed: false,
                requestedOffset,
                requestedLimit,
                visibleBaseResultCount: basePagedResults.length,
                totalBaseResultCount: baseResults.length,
            }),
            ...rerankSessionMeta,
            ...(listSession
                ? {
                      searchSessionId: listSession.id,
                      searchSessionExpiresAt: new Date(
                          listSession.expiresAt,
                      ).toISOString(),
                      hasMore:
                          listSession.state.status === 'building' ||
                          listSession.state.payload.listComplete !== true ||
                          (savedLibraryPage
                              ? savedLibraryPage.hasMoreCandidates
                              : pagedResults.length <
                                listSession.state.payload.baseResultIds.length),
                      nextOffset: pagedResults.length,
                  }
                : {}),
            ...(rebuilding && rerankSessionMeta
                ? { searchSessionRebuilt: true }
                : {}),
            ...(broadRerank
                ? {
                      hasMore: consumedBlock
                          ? basePagedResults.length ===
                            candidateBlockEnd - candidateBlockStart
                          : true,
                      nextOffset: nextCandidateOffset,
                  }
                : {}),
        },
    }
}

export const searchContentOptions: FunctionHandlerOptions = {
    requiresAuth: true,
}

/**
 * Unified search that combines shared parsing + relevance prep.
 *
 * DB path:
 * - Use direct retrieval when there is no named-entity filter. The search
 *   mode and backend determine whether it uses SQL or Qdrant.
 * - With a named-entity filter, use the `pageInteractions` storage methods
 *   for lexical or hybrid search.
 * - /api/v1/functions/search uses the rich API wrapper for response shaping and optional rerank
 * - this shared path still provides the core query/filtering behavior underneath both routes
 */
export async function searchContent(
    input: SearchContentInput,
    deps: FunctionHandlerDeps,
): Promise<SearchContentResult> {
    const { userId } = deps
    if (!userId) {
        throw new Error('User not authenticated')
    }
    try {
        const { prepared, executedSearch } =
            await prepareAndExecuteSearchWithRewriteGate({
                input,
                deps,
                executionOptions: {
                    includeExtraEntities: false,
                    includeNotes: input.includeNotes,
                },
            })
        const { results, extraEntities, chunkMatches } = executedSearch
        return {
            results: stripTranscriptPayloadsFromResults(results),
            extraEntities: stripTranscriptPayloadsFromResults(extraEntities),
            chunkMatches,
            meta: buildSearchMeta({
                offset: prepared.offset,
                limit: prepared.limit,
                returnedCount: results.length,
                remainingUsageBalance: EMPTY_SEARCH_REMAINING_USAGE_BALANCE,
            }),
        }
    } catch (error) {
        deps.services.logger.error('Search content error', { error })
        return {
            results: [],
            error: normalizeSearchError(error),
            meta: buildSearchMeta({
                offset: 0,
                limit: 0,
                returnedCount: 0,
                remainingUsageBalance: EMPTY_SEARCH_REMAINING_USAGE_BALANCE,
            }),
        }
    }
}
