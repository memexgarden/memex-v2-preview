import type { SearchBackgroundContentInput } from '../logic/types'
import { collectViewExpressionQueryTexts } from '@app/common/features/views/types'
import type { PreparedSearchRequestBase } from '@app/common/features/search/utils/stream-search'

export const DEFAULT_SEARCH_RELEVANCE_THRESHOLD = 6

export async function withExperimentalCoverageRanking(
    params: SearchBackgroundContentInput,
    isSettingEnabled: () => Promise<boolean>,
): Promise<SearchBackgroundContentInput> {
    if (typeof params.enableExperimentalCoverageRanking === 'boolean') {
        return params
    }

    return {
        ...params,
        enableExperimentalCoverageRanking: await isSettingEnabled(),
    }
}

/** A signed-in user's own lexical search, without a shared or demo scope. */
export function isDirectAuthenticatedLexicalSearch(
    params: SearchBackgroundContentInput,
    user: { uid: string } | null,
): boolean {
    return (
        user != null &&
        params.searchMode === 'lexical' &&
        !params.twitterBotDashboardTid?.trim() &&
        !params.demoSlug?.trim() &&
        !params.publicToken?.trim()
    )
}

/**
 * Whether a signed-in user's streamed search is prepared on the client. A
 * lexical search with text goes to the stream-search function.
 */
export function shouldPrepareStreamSearchOnClient(
    params: SearchBackgroundContentInput,
    user: { uid: string },
): boolean {
    return (
        !isPrivateLibraryBrowse(params) &&
        !(
            isDirectAuthenticatedLexicalSearch(params, user) &&
            Boolean(params.query?.trim())
        )
    )
}

function isPrivateLibraryBrowse(params: SearchBackgroundContentInput): boolean {
    return (
        !params.query?.trim() &&
        !params.publicToken?.trim() &&
        !params.demoSlug?.trim() &&
        !params.twitterBotDashboardTid?.trim()
    )
}

/**
 * Whether a prepared search runs as a direct database rpc instead of the
 * stream-search function.
 */
export function isDirectClientSearch(
    prepared: PreparedSearchRequestBase,
): boolean {
    const { viewIds, scopeExpression } = prepared.searchParams.filters
    // A saved view or a keyword rule needs the backend: only it can ask Qdrant
    // for the items a keyword rule matches, and the database fails without
    // them.
    const needsBackend =
        (viewIds?.length ?? 0) > 0 ||
        (scopeExpression != null &&
            collectViewExpressionQueryTexts(scopeExpression).length > 0)

    return (
        !needsBackend &&
        !prepared.requiresServerSideSearchPrep &&
        prepared.searchParams.queryText == null
    )
}

export function buildStreamSearchFunctionInput(
    params: SearchBackgroundContentInput,
): Record<string, unknown> {
    if (isPrivateLibraryBrowse(params)) {
        // Boot and foreground must serialize the same filters. Ranking and
        // search-session options do not participate in an ordered library read.
        return {
            streamLibraryBrowse: true,
            tag: params.tag,
            tagId: params.tagId,
            tagName: params.tagName,
            tag_ids: params.tag_ids,
            tagMatchStrategy: params.tagMatchStrategy,
            contentTypes: params.contentTypes,
            contentEntityIds: params.contentEntityIds,
            namedEntityIds: params.namedEntityIds,
            siteDomains: params.siteDomains ?? [],
            viewIds: params.viewIds,
            scopeExpression: params.scopeExpression,
            includeUserLibrary: params.includeUserLibrary,
            timeRange: {
                start: params.timeRange?.start,
                end: params.timeRange?.end,
            },
            dateFrom: params.dateFrom,
            dateTo: params.dateTo,
            dateBasis: params.dateBasis ?? 'saved',
            sortBy: params.sortBy ?? 'date-desc',
            includeFields: params.includeFields,
            excludeFields: params.excludeFields,
            includeNotes: params.includeNotes,
            libraryBrowseCursor: params.libraryBrowseCursor,
            offset: params.offset ?? 0,
            limit: params.limit,
        }
    }
    return {
        query: params.query,
        searchSessionId: params.searchSessionId,
        searchRequestId: params.searchRequestId,
        reuseSearchSession: params.reuseSearchSession,
        searchMode: params.searchMode,
        enableExperimentalCoverageRanking:
            params.enableExperimentalCoverageRanking,
        rewriteQuery: params.rewriteQuery,
        forceFullQueryProcessing: params.forceFullQueryProcessing,
        debugSearchRetrieval: params.debugSearchRetrieval,
        enableRerank: params.enableRerank,
        rerankWindow: params.rerankWindow,
        includeFields: params.includeFields,
        excludeFields: params.excludeFields,
        tag: params.tag,
        tagMatchStrategy: params.tagMatchStrategy,
        dateFrom: params.dateFrom,
        dateTo: params.dateTo,
        tag_ids: params.tag_ids,
        contentTypes: params.contentTypes,
        siteDomains: params.siteDomains,
        contentEntityIds: params.contentEntityIds,
        namedEntityIds: params.namedEntityIds,
        viewIds: params.viewIds,
        scopeExpression: params.scopeExpression,
        includeUserLibrary: params.includeUserLibrary,
        timeRange: params.timeRange,
        dateBasis: params.dateBasis,
        sortBy: params.sortBy,
        offset: params.offset,
        limit: params.limit,
        relevanceThreshold: params.relevanceThreshold,
        includeNotes: params.includeNotes,
        includeChunkContext: params.includeChunkContext,
        twitterBotDashboardTid: params.twitterBotDashboardTid,
        demoSlug: params.demoSlug,
        publicToken: params.publicToken,
    }
}
