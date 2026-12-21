import { Effect } from 'effect'
import { resolveHybridSearchRankingConfig } from '@app/common/features/search/ranking-config'
import {
    getSearchResultPageSize,
    isMemoryStyleSearchQuery,
    shouldEnableSearchRerank,
} from '@app/common/features/search/utils'
import { extractPeopleSearchTerms } from '@app/common/features/search/utils/stream-search'
import { collectViewExpressionTagIds } from '@app/common/features/views/types'
import type { FunctionHandlerDeps } from '../../../functions/types'
import { getEnv } from '../../../utils/env'
import { runBoundaryEffect } from '../../core/handlers/handler-effect'
import { hasJevKeyEffect } from './has-jev-key'
import { isReadOnlyDemoSearch } from './resolve-effective-search-user'
import {
    resolveSearchRetrievalBackend,
    type SearchRetrievalConfiguration,
} from './retrieval-backend'
import { normalizeHashInput } from './search-query-embedding-cache'
import { MAX_RERANK_WINDOW } from './search-rerank-logic'
import type { SearchServerPhaseTimings } from './search-server-timing'
import { resolveSearchSessionBaseScope } from './search-session-scope'
import type { DeferredSearchChunkContexts, SearchFlowInput } from './index'

const DEFAULT_LIMIT = 30
const DEFAULT_RERANK_WINDOW = 15
const MEMORY_QUERY_RERANK_WINDOW = 30

export type SearchFlowOptions = {
    isPublicSharedSearch?: boolean
    compactCards?: boolean
    userId?: string
    isDemoSearch?: boolean
    isTwitterBotPreview?: boolean
    /**
     * Receives the task that ranks and stores the query's whole result
     * list. The caller runs it after it has answered the request.
     */
    onSearchSessionBuild?: (build: () => Promise<void>) => void
    /**
     * When provided by a streaming caller, chunk contexts that are not
     * already ready when hydrated results finish are resolved
     * asynchronously via this promise instead of blocking the initial page.
     */
    onDeferredChunkContexts?: (
        promise: Promise<DeferredSearchChunkContexts>,
    ) => void
    /**
     * Receives the phase durations the flow measured, when it ran a search
     * rather than answering from a stored search session.
     */
    onServerTimings?: (timings: SearchServerPhaseTimings) => void
}

export type PrepareSearchFlowHelpers = {
    getSearchRetrievalConfiguration: () => SearchRetrievalConfiguration
    applySearchRankingExperimentConfig: (
        config: ReturnType<typeof resolveHybridSearchRankingConfig>,
    ) => ReturnType<typeof resolveHybridSearchRankingConfig>
    resolveNamedEntitySearchAccess: (
        input: SearchFlowInput,
        deps: FunctionHandlerDeps,
        userId: string,
    ) => Promise<boolean>
    buildSearchSessionRequestHash: (params: {
        userId: string
        input: SearchFlowInput
        searchMode: 'lexical' | 'hybrid'
        namedEntityIndexingEnabled?: boolean
        rankedBlock?: Record<string, unknown>
    }) => Promise<string>
}

/**
 * The search whose ranked result list a request can use: the same query and
 * sources, without the filters that only narrow its results. Undefined when
 * the request ranks in a way a stored list cannot reproduce: deep search
 * reranks candidate blocks, and a date sort orders by date.
 */
const resolveSearchSessionBaseInput = (params: {
    input: SearchFlowInput
    shouldRerank: boolean
}): SearchFlowInput | undefined => {
    const { input } = params
    if (
        input.persistSearchSession === false ||
        params.shouldRerank ||
        input.sortBy != null ||
        (input.query?.trim().length ?? 0) === 0
    ) {
        return undefined
    }
    const scope = resolveSearchSessionBaseScope(input.scopeExpression)
    if (!scope.supported) {
        return undefined
    }

    return {
        ...input,
        scopeExpression: scope.baseExpression,
        tagName: undefined,
        tagId: undefined,
        tag: undefined,
        tag_ids: undefined,
        tagMatchStrategy: undefined,
        dateFrom: undefined,
        dateTo: undefined,
        timeRange: undefined,
        contentTypes: undefined,
        siteDomains: undefined,
        namedEntityIds: undefined,
        offset: 0,
        limit: undefined,
        searchSessionId: undefined,
        reuseSearchSession: undefined,
    }
}

export function prepareSearchFlowEffect(
    input: SearchFlowInput,
    deps: FunctionHandlerDeps,
    options: SearchFlowOptions = {},
    helpers: PrepareSearchFlowHelpers,
) {
    return Effect.gen(function* () {
        const flowStartedAt = Date.now()
        const userId = options?.userId ?? deps.userId
        if (!userId) {
            return yield* Effect.fail(new Error('User not authenticated'))
        }

        const requestedOffset = Math.max(0, input.offset ?? 0)
        const requestedLimit = Math.max(
            1,
            input.limit ??
                getSearchResultPageSize(input.query) ??
                DEFAULT_LIMIT,
        )
        const searchMode = input.searchMode ?? 'hybrid'
        const defaultRerankWindow = isMemoryStyleSearchQuery(input.query)
            ? MEMORY_QUERY_RERANK_WINDOW
            : DEFAULT_RERANK_WINDOW
        const rerankWindow = Math.min(
            MAX_RERANK_WINDOW,
            Math.max(1, input.rerankWindow ?? defaultRerankWindow),
        )
        const shouldRerank =
            (yield* hasJevKeyEffect(deps)) &&
            input.sortBy == null &&
            searchMode === 'hybrid' &&
            (input.enableRerank ?? true) &&
            (input.forceRerank === true ||
                input.enableRerank === true ||
                shouldEnableSearchRerank(input.query))
        const broadRerank = shouldRerank && rerankWindow > requestedLimit
        // Text search ranks Qdrant's user-scoped candidates without reading the
        // library and checks membership per visible page. Debug output shows
        // the whole candidate pool, so it keeps the library-checked ranking.
        const pageMembershipCheck =
            searchMode === 'lexical' &&
            !shouldRerank &&
            input.sortBy == null &&
            input.debugSearchRetrieval !== true
        const shouldUseLightweightRerankCandidates =
            shouldRerank &&
            Boolean(input.query?.trim()) &&
            resolveSearchRetrievalBackend(
                userId,
                helpers.getSearchRetrievalConfiguration(),
            ) === 'qdrant'
        // Revisit the same fixed candidate block across its displayed pages.
        // Sliding an expanded window by one page would repeat promoted results.
        const candidateBlockStart = broadRerank
            ? Math.floor(requestedOffset / rerankWindow) * rerankWindow
            : requestedOffset
        const candidateBlockEnd = broadRerank
            ? candidateBlockStart + rerankWindow
            : requestedOffset + requestedLimit
        const effectiveDeps: FunctionHandlerDeps = { ...deps, userId }
        const blockWidth = candidateBlockEnd - candidateBlockStart
        const listener =
            deps.searchWorkflow.searchSessionStore.startInvalidation(deps)
        const sessionsEnabled =
            (!listener.configured || listener.isHealthy()) &&
            input.persistSearchSession !== false &&
            !isReadOnlyDemoSearch(effectiveDeps) &&
            !input.publicToken &&
            !options.isPublicSharedSearch &&
            !options.isDemoSearch &&
            !options.isTwitterBotPreview
        const searchSessionBaseInput = sessionsEnabled
            ? resolveSearchSessionBaseInput({ input, shouldRerank })
            : undefined
        const rankingDependsOnTags =
            shouldRerank &&
            Boolean(
                input.tag ||
                input.tagName ||
                input.tagId ||
                input.tag_ids?.length ||
                (input.scopeExpression &&
                    collectViewExpressionTagIds(input.scopeExpression).length),
            )
        const rankedBlock =
            shouldRerank &&
            input.query?.trim() &&
            sessionsEnabled &&
            (!rankingDependsOnTags || listener.isHealthy()) &&
            !input.forceFullQueryProcessing
                ? {
                      rankedBlocks: 1,
                      rerankOrderVersion: 1,
                      blockWidth,
                      rerankWindow,
                      broadRerank,
                      provider: getEnv('SEARCH_RERANK_PROVIDER'),
                      lightweight: getEnv('SEARCH_LIGHTWEIGHT_RANKING_MODE'),
                      coverage: input.enableExperimentalCoverageRanking,
                      rankingConfig: helpers.applySearchRankingExperimentConfig(
                          resolveHybridSearchRankingConfig({
                              queryText: input.query,
                              hasQueryEmbedding: searchMode === 'hybrid',
                              contentTypes: input.contentTypes,
                          }),
                      ),
                      debug: input.debugSearchRetrieval === true,
                      includeFields: input.includeFields,
                      excludeFields: input.excludeFields,
                      projection: input.projection,
                  }
                : undefined
        const isHybridNonEmptyQuery =
            searchMode === 'hybrid' && Boolean(input.query?.trim())
        const hasLexicalPeopleTerms =
            searchMode === 'lexical' &&
            extractPeopleSearchTerms(input).length > 0
        const usesSearchSession = Boolean(searchSessionBaseInput || rankedBlock)
        // Include the flag in the cache key when it can affect ranking. Hybrid
        // searches without a session resolve it alongside query preparation.
        const namedEntityIndexingEnabled =
            (usesSearchSession && isHybridNonEmptyQuery) ||
            hasLexicalPeopleTerms ||
            input.namedEntityIds?.length
                ? yield* Effect.tryPromise({
                      try: () =>
                          helpers.resolveNamedEntitySearchAccess(
                              input,
                              effectiveDeps,
                              userId,
                          ),
                      catch: (error) => error,
                  })
                : undefined
        const key = usesSearchSession
            ? yield* Effect.tryPromise({
                  try: () =>
                      helpers.buildSearchSessionRequestHash({
                          userId,
                          input: searchSessionBaseInput ?? input,
                          searchMode,
                          namedEntityIndexingEnabled:
                              isHybridNonEmptyQuery || hasLexicalPeopleTerms
                                  ? namedEntityIndexingEnabled
                                  : undefined,
                          rankedBlock,
                      }),
                  catch: (error) => error,
              })
            : undefined
        const rerankSessionKey = rankedBlock ? key : undefined
        const signature = normalizeHashInput({
            tagName: input.tagName,
            tagId: input.tagId,
            tag: input.tag,
            tag_ids: input.tag_ids,
            tagMatchStrategy: input.tagMatchStrategy,
            dateFrom: input.dateFrom,
            dateTo: input.dateTo,
            timeRange: input.timeRange,
            contentTypes: input.contentTypes,
            siteDomains: input.siteDomains,
            namedEntityIds: input.namedEntityIds,
            scopeExpression: input.scopeExpression,
        })
        return {
            input,
            rankingDependsOnTags,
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
            effectiveDeps,
        }
    })
}

export function prepareSearchFlow(
    input: SearchFlowInput,
    deps: FunctionHandlerDeps,
    options: SearchFlowOptions = {},
    helpers: PrepareSearchFlowHelpers,
) {
    return runBoundaryEffect(
        prepareSearchFlowEffect(input, deps, options, helpers),
        { signal: deps.request?.signal },
    )
}
