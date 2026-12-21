import { mapWithConcurrency } from '../../core/utils/map-with-concurrency'
import { beginForegroundSearch } from './qdrant-index-warm-up'
import type { SearchRetrievalExecutor } from '@app/common/features/page-interactions/types'
import { Logic } from '@app/common/features/core/logic/logic'
import type { BackendLogicProps } from '../../core/logic/types'
import {
    type createDirectSearchQueries,
    isDirectPgSearchAvailable,
    type DirectSearchPgTiming,
} from '../storage/pg-direct'
import type {
    QdrantCondition,
    QdrantFilter,
    QdrantGroupedSearchQuery,
    QdrantSearchGroup,
    QdrantSearchHit,
    QdrantSearchQuery,
    QdrantSearchStorage,
} from '../storage/qdrant-search-storage'
import {
    canRankWithPageMembershipCheck,
    canUseDirectQdrantUserScope,
    compileDirectQdrantUserScope,
    compileQdrantSearchScope,
    type QdrantContentScope,
    type QdrantScopeMode,
} from './qdrant-scope'
import {
    resolveSearchRetrievalBackend,
    type SearchRetrievalConfiguration,
} from './retrieval-backend'
import {
    computeStrictNamedEntityChunkRequirements,
    type StrictNamedEntityAnchorGroupInput,
    type StrictNamedEntityChunkRequirement,
} from './strict-named-entity-filter'

import type {
    PreResolvedQdrantSearchScope,
    SearchRetrievalContext,
    SearchRetrievalInput,
    SearchRetrievalTiming,
} from './search-retrieval-types'

export type {
    PreResolvedQdrantSearchScope,
    SearchRetrievalContext,
    SearchRetrievalTiming,
} from './search-retrieval-types'

type SearchRetrievalDeps = BackendLogicProps<'searchQdrant', 'search'> & {
    directUserScopeEnabled: boolean
    directQueries: Pick<
        ReturnType<typeof createDirectSearchQueries>,
        'callQdrantRerankCandidatesDirect'
    >
}

function record(value: unknown): Record<string, unknown> {
    return value != null && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {}
}

function stableJsonValue(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map(stableJsonValue)
    }
    if (value != null && typeof value === 'object') {
        const sorted: Record<string, unknown> = {}
        for (const key of Object.keys(
            value as Record<string, unknown>,
        ).sort()) {
            const entry = (value as Record<string, unknown>)[key]
            if (entry !== undefined) {
                sorted[key] = stableJsonValue(entry)
            }
        }
        return sorted
    }
    return value
}

function normalizeStringArray(value: unknown): string[] {
    return Array.isArray(value)
        ? value.filter((item): item is string => typeof item === 'string')
        : []
}

function normalizeOptionalString(value: unknown): string | null {
    return typeof value === 'string' && value.length > 0 ? value : null
}

/**
 * Canonical key for every filter/authorization parameter consumed by
 * `qdrant_search_content_scope_v1`. A speculative scope may only be reused when
 * this key matches the final retrieval payload verbatim.
 */
export function buildQdrantSearchScopeKey(
    payload: Record<string, unknown>,
): string {
    const rankingConfig = record(payload.p_ranking_config)
    const namedEntityRetrieval = record(rankingConfig.namedEntityRetrieval)
    const namedEntityEntities = Array.isArray(namedEntityRetrieval.entities)
        ? namedEntityRetrieval.entities
        : []

    return JSON.stringify(
        stableJsonValue({
            p_user_id: normalizeOptionalString(payload.p_user_id),
            p_view_ids: normalizeStringArray(payload.p_view_ids),
            p_include_user_library:
                typeof payload.p_include_user_library === 'boolean'
                    ? payload.p_include_user_library
                    : null,
            p_scope_expression: payload.p_scope_expression ?? null,
            p_tag_ids: normalizeStringArray(payload.p_tag_ids),
            p_tag_match_strategy:
                typeof payload.p_tag_match_strategy === 'string'
                    ? payload.p_tag_match_strategy
                    : 'AND',
            p_content_types: normalizeStringArray(payload.p_content_types),
            p_content_entity_ids: normalizeStringArray(
                payload.p_content_entity_ids,
            ),
            p_time_start: normalizeOptionalString(payload.p_time_start),
            p_time_end: normalizeOptionalString(payload.p_time_end),
            p_date_basis:
                typeof payload.p_date_basis === 'string'
                    ? payload.p_date_basis
                    : 'saved',
            mediaIntent: rankingConfig.mediaIntent ?? null,
            siteDomains: normalizeStringArray(rankingConfig.siteDomains),
            contentEntityIdsOnly: rankingConfig.contentEntityIdsOnly === true,
            namedEntityEntities,
        }),
    )
}

function parseEmbedding(value: unknown): number[] | undefined {
    if (value == null) return undefined
    const parsed: unknown =
        typeof value === 'string' ? JSON.parse(value) : value
    if (
        !Array.isArray(parsed) ||
        !parsed.every(
            (item) => typeof item === 'number' && Number.isFinite(item),
        )
    ) {
        throw new Error('Invalid search embedding')
    }
    return parsed as number[]
}

const cosine = (score: number): number => Math.max(-1, Math.min(1, score))

const MAX_GROUP_CANDIDATE_LIMIT = 4_000
// The largest keyword pool the grouped search used to send (4,000 documents ×
// 3 chunks); Postgres rejects more than 20,000.
const MAX_LEXICAL_CHUNK_CANDIDATES = 12_000
// Each dense search carries its query vector (~60 KB as JSON) and Qdrant
// rejects request bodies over 32 MB.
const DENSE_CHUNK_BATCH_SIZE = 128
const DENSE_CHUNK_BATCH_CONCURRENCY = 4

type QdrantDenseGroupedSearchQuery = QdrantGroupedSearchQuery & {
    kind: 'dense'
}

// Payload keys shared identically by every chunk of a content_id, so step 1
// already guarantees any top-level filter condition on them for each found
// document.
const DOCUMENT_LEVEL_FILTER_KEYS = new Set(['content_id', 'user_ids'])

function isDocumentLevelLeaf(condition: QdrantCondition): boolean {
    if ('key' in condition) {
        return DOCUMENT_LEVEL_FILTER_KEYS.has(condition.key)
    }
    if ('is_empty' in condition) {
        return DOCUMENT_LEVEL_FILTER_KEYS.has(condition.is_empty.key)
    }
    if ('is_null' in condition) {
        return DOCUMENT_LEVEL_FILTER_KEYS.has(condition.is_null.key)
    }
    return false
}

function isNestedFilter(condition: QdrantCondition): condition is QdrantFilter {
    return (
        !('key' in condition) &&
        !('nested' in condition) &&
        !('is_empty' in condition) &&
        !('is_null' in condition) &&
        !('has_id' in condition)
    )
}

function isPureDocumentLevelCondition(condition: QdrantCondition): boolean {
    if (isDocumentLevelLeaf(condition)) return true
    if (!isNestedFilter(condition)) return false
    return (
        (condition.must ?? []).every(isPureDocumentLevelCondition) &&
        (condition.should ?? []).every(isPureDocumentLevelCondition) &&
        (condition.must_not ?? []).every(isPureDocumentLevelCondition)
    )
}

/**
 * Strips document-level conditions already enforced by step 1 while preserving
 * chunk-level conditions (e.g. `chunk_type`, `revision`, `has_id`) verbatim.
 */
function stripRedundantDocumentConditions(
    filter: QdrantFilter,
): QdrantFilter | undefined {
    const must: QdrantCondition[] = []
    for (const condition of filter.must ?? []) {
        if (isPureDocumentLevelCondition(condition)) continue
        if (isNestedFilter(condition)) {
            const stripped = stripRedundantDocumentConditions(condition)
            if (!stripped) continue
            if (
                stripped.must?.length &&
                !stripped.should?.length &&
                !stripped.must_not?.length
            ) {
                must.push(...stripped.must)
            } else {
                must.push(stripped)
            }
            continue
        }
        must.push(condition)
    }
    const should =
        filter.should?.length &&
        !filter.should.every(isPureDocumentLevelCondition)
            ? filter.should
            : undefined
    const mustNot = filter.must_not?.filter(
        (condition) => !isPureDocumentLevelCondition(condition),
    )
    const result: QdrantFilter = {
        ...(must.length ? { must } : {}),
        ...(should ? { should } : {}),
        ...(mustNot?.length ? { must_not: mustNot } : {}),
    }
    return result.must || result.should || result.must_not ? result : undefined
}

/**
 * Dense grouped search in two steps. Qdrant's grouped search keeps searching
 * until each of the best groups holds `groupSize` chunks, which a document
 * with fewer chunks never does, so it spends all its rounds. Instead, find
 * the documents with one chunk each, as wide as the grouped search's first
 * round, then score each found document's best chunks with a search filtered
 * to that document (exact, since it covers only that document's chunks).
 */
async function queryDenseGroups(
    qdrant: Pick<QdrantSearchStorage, 'queryBatch' | 'queryGroupsBatch'>,
    queries: QdrantDenseGroupedSearchQuery[],
    signal?: AbortSignal,
): Promise<QdrantSearchGroup[][]> {
    const discovered = await qdrant.queryGroupsBatch(
        queries.map((query) => ({
            ...query,
            groupSize: 1,
            hnswEf: query.limit * query.groupSize,
        })),
        { signal },
    )
    const chunkSearches = discovered.flatMap((groups, index) => {
        const query = queries[index]
        const extraFilter = stripRedundantDocumentConditions(query.filter)
        return groups.map((group): QdrantSearchQuery => {
            const contentCondition: QdrantCondition = {
                key: 'content_id',
                match: { value: group.id },
            }
            const filter: QdrantFilter = extraFilter
                ? {
                      ...extraFilter,
                      must: [contentCondition, ...(extraFilter.must ?? [])],
                  }
                : { must: [contentCondition] }
            return {
                kind: 'dense',
                vector: query.vector,
                filter,
                limit: query.groupSize,
                ...(query.scoreThreshold == null
                    ? {}
                    : { scoreThreshold: query.scoreThreshold }),
            }
        })
    })
    const batches: QdrantSearchQuery[][] = []
    for (
        let start = 0;
        start < chunkSearches.length;
        start += DENSE_CHUNK_BATCH_SIZE
    )
        batches.push(chunkSearches.slice(start, start + DENSE_CHUNK_BATCH_SIZE))
    const chunkHits = (
        await mapWithConcurrency({
            items: batches,
            concurrency: DENSE_CHUNK_BATCH_CONCURRENCY,
            mapper: (batch) => qdrant.queryBatch(batch, { signal }),
        })
    ).flat()
    let next = 0
    // A document deleted between the two steps has no chunks left.
    return discovered.map((groups) =>
        groups.flatMap((group) => {
            const hits = chunkHits[next++]
            return hits.length ? [{ id: group.id, hits }] : []
        }),
    )
}

function resolveParentChunkCap(section: unknown): number {
    const raw = Number(record(section).parentChunkCap)
    if (!Number.isFinite(raw)) return 3
    return Math.min(20, Math.max(1, Math.round(raw)))
}

interface QdrantSemanticAnchor {
    key: string
    kind: 'anchor' | 'phrase'
    weight: number
    vector: number[]
}

interface QdrantSemanticAnchorScore {
    search_chunk_id: string
    anchor_key: string
    anchor_kind: 'anchor' | 'phrase'
    weight: number
    semantic_score: number
}

/** Coordinates retrieval; persistence adapters do not own scope or rollout decisions. */
export class SearchRetrievalLogic extends Logic<SearchRetrievalDeps, object> {
    constructor(deps: SearchRetrievalDeps) {
        super({ deps, initialState: {} })
    }

    async execute(input: SearchRetrievalInput): Promise<unknown> {
        input.signal?.throwIfAborted()
        const { payload } = input.params
        const text =
            typeof payload.p_query_text === 'string'
                ? payload.p_query_text.trim()
                : ''
        const embedding = parseEmbedding(payload.p_query_embedding)
        const finish = text || embedding ? beginForegroundSearch() : undefined
        try {
            return await this.retrieve(input, text, embedding)
        } finally {
            finish?.()
        }
    }

    private async retrieve(
        input: SearchRetrievalInput,
        text: string,
        embedding: number[] | undefined,
    ): Promise<unknown> {
        const {
            params,
            context,
            configuration,
            onTiming,
            preResolvedScope,
            signal,
        } = input
        const startedAt = Date.now()
        const { payload } = params
        if (typeof payload.p_user_id !== 'string')
            throw new Error('Search requires a user')
        const backend = resolveSearchRetrievalBackend(
            payload.p_user_id,
            configuration,
        )
        // Empty-query browsing remains relational; all text/semantic retrieval uses Qdrant.
        if (!text && !embedding) {
            const result = await this.deps.services.search.executeSearchRpc({
                ...context,
                ...params,
            })
            onTiming?.({
                backend: 'postgres',
                scopeMs: 0,
                candidateMs: 0,
                compositionMs: Date.now() - startedAt,
                totalMs: Date.now() - startedAt,
                candidateLimit: 0,
                lexicalCandidates: 0,
                vectorCandidates: 0,
                results: Array.isArray(result) ? result.length : 0,
            })
            return result
        }
        const qdrant = this.deps.storage.searchQdrant
        if (!qdrant)
            throw new Error(
                'Qdrant search is selected but QDRANT_URL is not configured',
            )
        const scopeStartedAt = Date.now()
        const useDirectUserScope = canUseDirectQdrantUserScope(payload, {
            enabled: this.deps.directUserScopeEnabled,
        })
        let scope: QdrantContentScope
        if (useDirectUserScope) {
            scope = compileDirectQdrantUserScope(payload.p_user_id)
        } else {
            const requestedScopeKey = buildQdrantSearchScopeKey(payload)
            scope =
                preResolvedScope?.scopeKey === requestedScopeKey
                    ? await preResolvedScope.resolve()
                    : compileQdrantSearchScope(
                          await this.deps.services.search.executeSearchRpc({
                              ...context,
                              rpcName: 'qdrant_search_content_scope_v1',
                              payload: { p_search_params: payload },
                          }),
                      )
        }
        signal?.throwIfAborted()
        const scopeMs = useDirectUserScope ? 0 : Date.now() - scopeStartedAt
        if (scope.mode === 'postgres_content_ids' && !scope.contentIds.length) {
            onTiming?.({
                backend,
                scopeMode: scope.mode,
                scopeMs,
                candidateMs: 0,
                compositionMs: 0,
                totalMs: Date.now() - startedAt,
                candidateLimit: 0,
                lexicalCandidates: 0,
                vectorCandidates: 0,
                results: 0,
            })
            return []
        }
        const requestedRanking = record(payload.p_ranking_config)
        const coverageTerms =
            requestedRanking.internalOutputMode === 'ranking'
                ? normalizeStringArray(requestedRanking.internalCoverageTerms)
                : []
        // Qdrant's user_ids follow saves asynchronously, so they only skip
        // the library when the caller checks membership per visible page.
        const pageMembershipCheck =
            useDirectUserScope &&
            requestedRanking.internalPageMembershipCheck === true &&
            requestedRanking.internalOutputMode === 'ranking' &&
            canRankWithPageMembershipCheck(payload)
        const ranking =
            requestedRanking.internalOutputMode === 'ranking'
                ? {
                      ...requestedRanking,
                      // Postgres reads no text for ranking: it learns the
                      // coverage words from internalCoverageTermChunkIds.
                      internalCoverageTerms: [],
                  }
                : requestedRanking
        const anchors: QdrantSemanticAnchor[] = Array.isArray(
            payload.p_anchor_embeddings,
        )
            ? payload.p_anchor_embeddings.flatMap((anchor) => {
                  const candidate = record(anchor)
                  const vector = parseEmbedding(candidate.embedding)
                  const key =
                      typeof candidate.key === 'string'
                          ? candidate.key.trim().toLowerCase()
                          : ''
                  if (!vector || !key) return []
                  const kind = candidate.kind === 'phrase' ? 'phrase' : 'anchor'
                  const rawWeight = Number(candidate.weight ?? 1)
                  return [
                      {
                          key,
                          kind,
                          weight: Number.isFinite(rawWeight)
                              ? Math.max(Math.min(rawWeight, 1), 0.000001)
                              : 1,
                          vector,
                      },
                  ]
              })
            : []
        const limit = Math.max(1, Number(payload.p_limit ?? 30))
        const offset = Math.max(0, Number(payload.p_offset ?? 0))
        if (!Number.isSafeInteger(limit) || !Number.isSafeInteger(offset))
            throw new Error('Invalid search pagination')
        // A caller that ranks a whole result list names its candidate pool
        // in unique content_id groups. That pool is never widened.
        const requestedCandidateLimit = Number(ranking.internalCandidateLimit)
        const fixedCandidateLimit =
            Number.isSafeInteger(requestedCandidateLimit) &&
            requestedCandidateLimit > 0
                ? Math.min(MAX_GROUP_CANDIDATE_LIMIT, requestedCandidateLimit)
                : undefined
        const isDateSort =
            payload.p_sort_by === 'date-asc' ||
            payload.p_sort_by === 'date-desc'
        // Postgres keeps each document's best `fts.parentChunkCap` keyword
        // chunks, so ask for twice that many chunks per requested document:
        // documents with more matching chunks than the cap use up the rest.
        const lexicalChunksPerDocument = resolveParentChunkCap(ranking.fts) * 2
        // Dense scoring multiplies raw cosine similarity by chunk_type weight
        // (e.g. title = 3.0 vs body = 0.8), so request a small buffer above
        // vector.parentChunkCap per document.
        const vectorGroupSize = Math.min(
            20,
            resolveParentChunkCap(ranking.vector) + 2,
        )
        // Growing the pool between date-sorted pages admits newer matches into
        // later pages. Use the full supported group pool for chronological pages.
        let candidateLimit =
            fixedCandidateLimit ??
            (isDateSort
                ? MAX_GROUP_CANDIDATE_LIMIT
                : Math.min(
                      MAX_GROUP_CANDIDATE_LIMIT,
                      Math.max(256, (offset + limit) * 4),
                  ))
        let candidateMs = 0
        let compositionMs = 0
        const directPgTiming: DirectSearchPgTiming = {
            poolAcquireMs: 0,
            transactionSetupMs: 0,
            queryRoundTripMs: 0,
            commitMs: 0,
        }
        while (true) {
            // Keyword candidates are chunk ids and scores only. Postgres reads
            // each chunk's document from content_search_chunks and groups them,
            // so Qdrant does not read point payloads for them.
            const lexicalQuery: QdrantSearchQuery | undefined = text
                ? {
                      kind: 'lexical',
                      text,
                      filter: scope.filter,
                      limit: Math.min(
                          MAX_LEXICAL_CHUNK_CANDIDATES,
                          candidateLimit * lexicalChunksPerDocument,
                      ),
                  }
                : undefined
            const denseQueries: QdrantDenseGroupedSearchQuery[] = []
            const vectorLimit = scope.namedEntityContentIds.length
                ? Math.min(
                      candidateLimit,
                      Math.floor(MAX_GROUP_CANDIDATE_LIMIT / 2),
                  )
                : candidateLimit
            if (embedding) {
                denseQueries.push({
                    kind: 'dense',
                    vector: embedding,
                    filter: scope.filter,
                    limit: vectorLimit,
                    groupBy: 'content_id',
                    groupSize: vectorGroupSize,
                })
                if (scope.namedEntityContentIds.length)
                    denseQueries.push({
                        kind: 'dense',
                        vector: embedding,
                        filter: {
                            must: [
                                scope.filter,
                                {
                                    key: 'content_id',
                                    match: { any: scope.namedEntityContentIds },
                                },
                            ],
                        },
                        limit: vectorLimit,
                        groupBy: 'content_id',
                        groupSize: vectorGroupSize,
                    })
            }
            const anchorStart = denseQueries.length
            for (const anchor of anchors)
                denseQueries.push({
                    kind: 'dense',
                    vector: anchor.vector,
                    filter: scope.filter,
                    limit: Math.min(
                        candidateLimit,
                        Math.max(
                            1,
                            Math.floor(
                                MAX_GROUP_CANDIDATE_LIMIT / anchors.length,
                            ),
                        ),
                    ),
                    groupBy: 'content_id',
                    groupSize: vectorGroupSize,
                    scoreThreshold: Number(
                        ranking.semanticAnchorThreshold ?? 0.7,
                    ),
                })
            const candidateStartedAt = Date.now()
            const lexicalHits = lexicalQuery
                ? qdrant.queryChunkScores(lexicalQuery, {
                      signal,
                  })
                : Promise.resolve([])
            // Per coverage word, the keyword chunks that contain it, as ids
            // only. Postgres maps them to their documents.
            const coverageHits = lexicalHits.then((hits) => {
                const hitIds = hits.map((hit) => hit.id)
                return Promise.all(
                    coverageTerms.map((term) =>
                        hitIds.length > 0
                            ? qdrant.queryChunkScores(
                                  {
                                      kind: 'lexical',
                                      text: term,
                                      // hitIds came from the scoped
                                      // keyword query, so they are in scope.
                                      filter: { must: [{ has_id: hitIds }] },
                                      limit: hitIds.length,
                                  },
                                  { signal },
                              )
                            : [],
                    ),
                )
            })
            const [lexical, groupResults, coverageTermHits] = await Promise.all(
                [
                    lexicalHits,
                    queryDenseGroups(qdrant, denseQueries, signal),
                    coverageHits,
                ],
            )
            candidateMs += Date.now() - candidateStartedAt
            const denseById = new Map(
                groupResults
                    .slice(0, anchorStart)
                    .flatMap((groups) => groups.flatMap((group) => group.hits))
                    .map((hit) => [hit.id, hit]),
            )
            const semanticAnchorScores = new Map<
                string,
                QdrantSemanticAnchorScore
            >()
            for (const [index, anchorGroups] of groupResults
                .slice(anchorStart)
                .entries()) {
                const anchor = anchors[index]
                if (!anchor) continue
                for (const group of anchorGroups) {
                    for (const hit of group.hits) {
                        const score: QdrantSemanticAnchorScore = {
                            search_chunk_id: hit.id,
                            anchor_key: anchor.key,
                            anchor_kind: anchor.kind,
                            weight: anchor.weight,
                            semantic_score: cosine(hit.score),
                        }
                        const scoreKey = `${score.search_chunk_id}:${score.anchor_key}:${score.anchor_kind}`
                        const existing = semanticAnchorScores.get(scoreKey)
                        if (
                            !existing ||
                            score.semantic_score > existing.semantic_score
                        ) {
                            semanticAnchorScores.set(scoreKey, score)
                        }
                    }
                }
            }
            const anchorScores = [...semanticAnchorScores.values()]
            const anchorIds = [
                ...new Set(anchorScores.map((score) => score.search_chunk_id)),
            ]
            const anchorOnlyIds = anchorIds.filter((id) => !denseById.has(id))
            if (embedding && anchorOnlyIds.length) {
                const rescoreStartedAt = Date.now()
                const [rescored] = await qdrant.queryBatch(
                    [
                        {
                            kind: 'dense',
                            vector: embedding,
                            // The anchor queries were scoped, so their
                            // chunk ids are in scope.
                            filter: { must: [{ has_id: anchorOnlyIds }] },
                            limit: anchorOnlyIds.length,
                        },
                    ],
                    { signal },
                )
                candidateMs += Date.now() - rescoreStartedAt
                for (const hit of rescored) denseById.set(hit.id, hit)
            }
            const dense = [...denseById.values()]
            const matchMode =
                typeof payload.p_query_text_match_mode === 'string'
                    ? payload.p_query_text_match_mode
                    : 'OR'
            const requireStrictTextMatch =
                Boolean(text) && matchMode.toUpperCase() !== 'OR'
            const namedEntityEntities = Array.isArray(
                record(ranking.namedEntityRetrieval).entities,
            )
                ? (record(ranking.namedEntityRetrieval).entities as unknown[])
                : []
            const hasActiveNamedEntities = namedEntityEntities.some((item) => {
                const entry = record(item)
                const role = entry.role
                const confidence = Number(entry.confidence)
                return (
                    (role === 'subject' || role === 'reference') &&
                    Number.isFinite(confidence) &&
                    confidence > 0
                )
            })
            let strictNamedEntityChunkRequirements:
                | StrictNamedEntityChunkRequirement[]
                | undefined
            if (
                requireStrictTextMatch &&
                embedding &&
                hasActiveNamedEntities &&
                scope.namedEntityContentIds.length > 0
            ) {
                const namedEntityContentIdSet = new Set(
                    scope.namedEntityContentIds,
                )
                const namedEntityCandidateChunkIds = dense
                    .filter((hit) =>
                        namedEntityContentIdSet.has(hit.payload.content_id),
                    )
                    .map((hit) => hit.id)
                const rawAnchorGroups =
                    Array.isArray(payload.p_anchor_groups) &&
                    payload.p_anchor_groups.length > 0
                        ? payload.p_anchor_groups
                        : record(ranking.strictIntent).anchorGroups
                const strictAnchorGroups: StrictNamedEntityAnchorGroupInput[] =
                    Array.isArray(rawAnchorGroups)
                        ? rawAnchorGroups.flatMap((group) => {
                              const entry = record(group)
                              const key =
                                  typeof entry.key === 'string'
                                      ? entry.key.trim()
                                      : ''
                              if (!key) return []
                              return [
                                  {
                                      key,
                                      exactTerms: normalizeStringArray(
                                          entry.exact_terms,
                                      ),
                                  },
                              ]
                          })
                        : []
                const strictFilterStartedAt = Date.now()
                strictNamedEntityChunkRequirements =
                    await computeStrictNamedEntityChunkRequirements({
                        qdrant,
                        queryText: text,
                        matchMode,
                        candidateChunkIds: namedEntityCandidateChunkIds,
                        anchorGroups: strictAnchorGroups,
                        signal,
                    })
                candidateMs += Date.now() - strictFilterStartedAt
            }
            // When direct Qdrant user-scoping runs with a pure excluded-content-type
            // scope expression, Qdrant only scopes by user_ids; let Postgres filter
            // the candidate IDs against `v_scope_excluded_content_types`.
            const candidatesInScope =
                !useDirectUserScope || payload.p_scope_expression == null
            signal?.throwIfAborted()
            const compositionStartedAt = Date.now()
            const compositionPayload = {
                ...payload,
                p_user_id: payload.p_user_id,
                p_ranking_config: {
                    ...ranking,
                    internalLexicalChunkScores: lexical.map((hit) => ({
                        search_chunk_id: hit.id,
                        fts_score: hit.score,
                    })),
                    internalVectorChunkScores: dense.map(
                        (hit: QdrantSearchHit) => [
                            hit.id,
                            hit.payload.content_id,
                            hit.payload.chunk_type ?? 'default',
                            cosine(hit.score),
                        ],
                    ),
                    ...(coverageTerms.length > 0
                        ? {
                              internalCoverageTermChunkIds: coverageTerms.map(
                                  (term, index) => ({
                                      term,
                                      search_chunk_ids: coverageTermHits[
                                          index
                                      ].map((hit) => hit.id),
                                  }),
                              ),
                          }
                        : {}),
                    internalSemanticAnchorChunkIds: anchorIds,
                    internalSemanticAnchorChunkScores: anchorScores,
                    ...(strictNamedEntityChunkRequirements !== undefined
                        ? {
                              internalNamedEntityStrictChunkRequirements:
                                  strictNamedEntityChunkRequirements,
                          }
                        : {}),
                    // When candidates are already in scope (Postgres scope
                    // ran, or direct user scope has no scope expression),
                    // Postgres looks up library entries by ID directly.
                    internalCandidatesInScope: candidatesInScope,
                    internalPageMembershipCheck: pageMembershipCheck,
                },
            }
            const rpcName =
                ranking.internalOutputMode === 'ranking'
                    ? 'qdrant_rerank_candidates_v1'
                    : 'qdrant_hybrid_search_v1'
            const usesDirectPg =
                rpcName === 'qdrant_rerank_candidates_v1' &&
                isDirectPgSearchAvailable()
            const result = usesDirectPg
                ? await this.deps.directQueries.callQdrantRerankCandidatesDirect(
                      compositionPayload,
                      context,
                      (timing) => {
                          directPgTiming.poolAcquireMs += timing.poolAcquireMs
                          directPgTiming.transactionSetupMs +=
                              timing.transactionSetupMs
                          directPgTiming.queryRoundTripMs +=
                              timing.queryRoundTripMs
                          directPgTiming.commitMs += timing.commitMs
                      },
                  )
                : await this.deps.services.search.executeSearchRpc({
                      ...context,
                      rpcName,
                      payload: compositionPayload,
                  })
            compositionMs += Date.now() - compositionStartedAt
            if (!Array.isArray(result))
                throw new Error(
                    'Qdrant search composition returned an invalid response',
                )
            // A full vector pool can extend well past the SQL relevance
            // cutoff. Only widen it if the last document still qualifies.
            // People and named entities can admit lower-scoring documents.
            const threshold = payload.p_relevance_threshold
            const checkVectorCutoff =
                fixedCandidateLimit == null &&
                embedding != null &&
                typeof threshold === 'number' &&
                !hasActiveNamedEntities &&
                !scope.namedEntityContentIds.length &&
                !normalizeStringArray(payload.p_people_search_terms).length
            const moreCandidates =
                lexical.length === lexicalQuery?.limit ||
                groupResults.some(
                    (groups, index) =>
                        groups.length === denseQueries[index].limit &&
                        (index >= anchorStart ||
                            !checkVectorCutoff ||
                            groups[groups.length - 1].hits.some(
                                (hit) => cosine(hit.score) >= threshold,
                            )),
                )
            // Refill when ranking evidence or excluded-content-type filtering
            // removes candidates below the requested limit.
            if (
                fixedCandidateLimit == null &&
                result.length < limit &&
                moreCandidates &&
                candidateLimit < MAX_GROUP_CANDIDATE_LIMIT
            ) {
                candidateLimit = Math.min(
                    MAX_GROUP_CANDIDATE_LIMIT,
                    candidateLimit * 2,
                )
                continue
            }
            onTiming?.({
                backend,
                scopeMode: scope.mode,
                scopeMs,
                candidateMs,
                compositionMs,
                compositionTransport: usesDirectPg ? 'direct-pg' : 'postgrest',
                ...(usesDirectPg ? directPgTiming : {}),
                totalMs: Date.now() - startedAt,
                candidateLimit,
                moreCandidates,
                lexicalCandidates: lexical.length,
                vectorCandidates: dense.length,
                results: result.length,
            })
            return result
        }
    }
}
