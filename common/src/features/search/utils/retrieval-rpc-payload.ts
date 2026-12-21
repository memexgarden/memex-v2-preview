import type { NamedEntityRetrievalPlan } from '@app/common/features/named-entities/types'
import type { SearchIncludeNotesOption } from '@app/common/features/cloud-functions/services/types'
import type { CommonJson } from '@app/common/storage/database-client-types'
import { getNowIso } from '@app/common/storage/database-helpers'
import { resolveHybridSearchRankingConfig } from '../ranking-config'
import type { SearchEntitiesFilters } from '../types'
import {
    buildSearchQueryText,
    getSearchPrePaginationCoverageConfig,
    type SearchAnchorEmbedding,
    type SearchAnchorGroup,
    type SearchPhraseGroup,
    type SearchQueryTextMatchMode,
    type SearchRewriteClassification,
} from '.'

export type SearchRetrievalRpcName = 'lexical_search_v2' | 'hybrid_search_v2'

export type SearchRetrievalRpcParams = {
    namedEntityRetrieval?: NamedEntityRetrievalPlan
    queryEmbedding?: number[]
    queryText?: string
    enableExperimentalCoverageRanking?: boolean
    peopleSearchTerms?: string[]
    queryTextMatchMode?: SearchQueryTextMatchMode
    strictIntentApplied?: boolean
    rewriteClassification?: SearchRewriteClassification
    anchorGroups?: SearchAnchorGroup[]
    phraseGroups?: SearchPhraseGroup[]
    anchorEmbeddings?: SearchAnchorEmbedding[]
    filters?: SearchEntitiesFilters
    offset?: number
    limit?: number
    relevanceThreshold?: number
    user_id: string
}

export type SearchRetrievalRpcPayload = Record<string, unknown> & {
    p_user_id: string
}

const toPgVector = (embedding: number[]): string => `[${embedding.join(',')}]`

const toCommonJson = (value: unknown): CommonJson => value as CommonJson

const normalizeIncludeNotesForRpc = (
    includeNotes: SearchIncludeNotesOption | undefined,
): CommonJson => {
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

const withInternalCoverageRankingConfig = (params: {
    rankingConfig: ReturnType<typeof resolveHybridSearchRankingConfig>
    internalCoverageTerms?: string[]
    internalCoverageMode?: 'canonical_chunks_v1'
}) => ({
    ...params.rankingConfig,
    ...(params.internalCoverageTerms != null
        ? { internalCoverageTerms: params.internalCoverageTerms }
        : {}),
    ...(params.internalCoverageMode != null
        ? { internalCoverageMode: params.internalCoverageMode }
        : {}),
})

const getEffectiveSearchAnchorGroups = (params: {
    anchorGroups?: SearchAnchorGroup[]
    rankingConfig: ReturnType<typeof resolveHybridSearchRankingConfig>
}): SearchAnchorGroup[] | undefined => {
    if (params.anchorGroups != null && params.anchorGroups.length > 0) {
        return params.anchorGroups
    }

    const strictIntent = (
        params.rankingConfig as {
            strictIntent?: { anchorGroups?: unknown }
        }
    ).strictIntent
    if (!Array.isArray(strictIntent?.anchorGroups)) {
        return undefined
    }

    return strictIntent.anchorGroups.map((anchorGroup) => {
        const record =
            anchorGroup != null &&
            typeof anchorGroup === 'object' &&
            !Array.isArray(anchorGroup)
                ? (anchorGroup as Record<string, unknown>)
                : {}
        const rawExactTerms = record.exactTerms ?? record.exact_terms
        return {
            key: typeof record.key === 'string' ? record.key : '',
            exactTerms: Array.isArray(rawExactTerms)
                ? rawExactTerms.filter(
                      (term): term is string => typeof term === 'string',
                  )
                : [],
            weight:
                typeof record.weight === 'number' &&
                Number.isFinite(record.weight)
                    ? record.weight
                    : 0,
        }
    })
}

/**
 * The filters a search rpc receives. `contentEntityIds` is the resolved
 * scope: the explicit ids, narrowed by any named-entity filter.
 */
export function canonicalizeSearchFilters(
    filters: SearchEntitiesFilters,
    contentEntityIds: string[],
): SearchEntitiesFilters {
    const viewIds = [...new Set(filters.viewIds ?? [])].filter(
        (viewId) => typeof viewId === 'string' && viewId.length > 0,
    )
    const hasNamedEntityFilter = (filters.namedEntityIds?.length ?? 0) > 0

    return {
        ...filters,
        contentEntityIds,
        viewIds,
        includeUserLibrary: hasNamedEntityFilter
            ? false
            : filters.includeUserLibrary,
    }
}

/**
 * The arguments of a `lexical_search_v2` or `hybrid_search_v2` call.
 * `searchFilters` are `params.filters` after `canonicalizeSearchFilters`.
 * The lexical rpc ignores embeddings and the named-entity retrieval plan.
 */
export function buildSearchRetrievalRpcPayload(
    rpcName: SearchRetrievalRpcName,
    params: SearchRetrievalRpcParams,
    searchFilters: SearchEntitiesFilters | undefined,
    options:
        | {
              includeNotes: SearchIncludeNotesOption | undefined
              libraryBrowseCursor?: string | null
              streamBrowseDetails?: boolean
          }
        | { omitIncludeNotes: true },
): SearchRetrievalRpcPayload {
    const isHybrid = rpcName === 'hybrid_search_v2'
    const {
        queryText,
        peopleSearchTerms,
        queryTextMatchMode = 'OR',
        strictIntentApplied = false,
        rewriteClassification,
        anchorGroups,
        phraseGroups,
        filters,
        offset = 0,
        limit = 30,
        relevanceThreshold = 0.5,
    } = params
    const queryEmbedding = isHybrid ? params.queryEmbedding : undefined
    const anchorEmbeddings = isHybrid ? params.anchorEmbeddings : undefined
    const namedEntityRetrieval = isHybrid
        ? params.namedEntityRetrieval
        : undefined
    const searchQueryText =
        typeof queryText === 'string'
            ? buildSearchQueryText(queryText, queryTextMatchMode)
            : undefined
    const rankingConfig = resolveHybridSearchRankingConfig({
        queryText,
        queryTextMatchMode,
        strictIntentApplied,
        hasQueryEmbedding: queryEmbedding != null,
        contentTypes: filters?.contentTypes ?? [],
        mediaIntent: filters?.mediaIntent,
    })
    const shouldIncludeStrictIntentEvidence = strictIntentApplied === true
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
        strictIntentApplied,
        anchorGroups,
        phraseGroups,
        anchorEmbeddings,
    })
    const prePaginationCoverageConfig =
        params.enableExperimentalCoverageRanking === true
            ? getSearchPrePaginationCoverageConfig({
                  query: queryText,
                  matchMode: queryTextMatchMode,
                  sortBy: searchFilters?.sortBy,
                  rewriteClassification,
                  anchorGroups: getEffectiveSearchAnchorGroups({
                      anchorGroups,
                      rankingConfig: rpcRankingConfig,
                  }),
                  peopleSearchTerms,
              })
            : undefined
    const rpcRankingConfigWithCoverage = withInternalCoverageRankingConfig({
        rankingConfig: rpcRankingConfig,
        internalCoverageTerms:
            prePaginationCoverageConfig?.internalCoverageTerms,
        internalCoverageMode: prePaginationCoverageConfig?.internalCoverageMode,
    })

    return {
        p_user_id: params.user_id,
        ...(isHybrid
            ? {
                  p_query_embedding: queryEmbedding
                      ? toPgVector(queryEmbedding)
                      : undefined,
              }
            : {}),
        p_query_text:
            typeof searchQueryText === 'string' && searchQueryText.length > 0
                ? searchQueryText
                : undefined,
        p_query_text_match_mode: queryTextMatchMode,
        p_people_search_terms: peopleSearchTerms ?? [],
        p_anchor_groups: serializedAnchorGroups,
        p_phrase_groups: serializedPhraseGroups,
        ...(isHybrid
            ? { p_anchor_embeddings: serializedAnchorEmbeddings }
            : {}),
        p_view_ids: searchFilters?.viewIds ?? [],
        p_include_user_library: searchFilters?.includeUserLibrary,
        p_scope_expression: searchFilters?.scopeExpression
            ? toCommonJson(searchFilters.scopeExpression)
            : undefined,
        p_tag_ids: searchFilters?.tag_ids ?? [],
        p_tag_match_strategy: searchFilters?.tagMatchStrategy ?? 'AND',
        p_content_types: searchFilters?.contentTypes ?? [],
        p_content_entity_ids: searchFilters?.contentEntityIds ?? [],
        p_time_start:
            searchFilters?.timeRange?.start != null
                ? getNowIso(searchFilters.timeRange.start)
                : undefined,
        p_time_end:
            searchFilters?.timeRange?.end != null
                ? getNowIso(searchFilters.timeRange.end)
                : undefined,
        ...(searchFilters?.sortBy != null
            ? { p_sort_by: searchFilters.sortBy }
            : {}),
        p_date_basis: searchFilters?.dateBasis ?? 'saved',
        p_offset: offset,
        p_limit: limit,
        p_relevance_threshold: relevanceThreshold,
        ...('includeNotes' in options
            ? {
                  p_include_notes: normalizeIncludeNotesForRpc(
                      options.includeNotes,
                  ),
              }
            : {}),
        p_ranking_config: JSON.parse(
            JSON.stringify({
                ...rpcRankingConfigWithCoverage,
                mediaIntent: filters?.mediaIntent,
                siteDomains: searchFilters?.siteDomains,
                ...('libraryBrowseCursor' in options
                    ? { libraryBrowseCursor: options.libraryBrowseCursor }
                    : {}),
                ...('streamBrowseDetails' in options &&
                options.streamBrowseDetails
                    ? { streamBrowseDetails: true }
                    : {}),
                ...(queryEmbedding && namedEntityRetrieval?.entities.length
                    ? { namedEntityRetrieval }
                    : {}),
            }),
        ) as CommonJson,
    }
}
