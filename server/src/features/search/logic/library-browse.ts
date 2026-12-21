import type { SearchStreamEvent } from '@app/common/features/cloud-functions/services/types'
import { isUuidString } from '@app/common/features/page-interactions/id-policy'
import {
    mapHybridSearchRowsToContentEntities,
    mapSearchReferenceRows,
    mapTagRowToEntity,
    type HybridSearchRow,
} from '@app/common/features/page-interactions/storage'
import type {
    SearchResultNotePresence,
    SearchResultNotePresenceByContentEntityId,
} from '@app/common/features/page-interactions/types'
import {
    serializeCompactTagEntity,
    type CompactTagEntity,
} from '@app/common/features/page-interactions/utils/compact-tag'
import {
    SearchRequestPreparationLogic,
    buildSearchMeta,
} from '@app/common/features/search/logic'
import type { SearchEntitiesFilters } from '@app/common/features/search/types'
import {
    buildSearchRetrievalRpcPayload,
    canonicalizeSearchFilters,
} from '@app/common/features/search/utils/retrieval-rpc-payload'
import type { PreparedSearchRequestBase } from '@app/common/features/search/utils/stream-search'
import type { FunctionHandlerDeps } from '../../../functions/types'
import {
    type DirectLexicalSearchArgs,
    type DirectLibraryBrowsePageArgs,
    type PgAuthContext,
} from '../storage/pg-direct'
import {
    buildSearchServerTiming,
    type SearchServerRequest,
} from './search-server-timing'
import type { StreamSearchInput } from './stream-search-logic'

const EMPTY_CONTENT_ENTITY_FILTER_SENTINEL =
    '00000000-0000-0000-0000-000000000000'

type AuthenticatedPgAuthContext = Extract<
    PgAuthContext,
    { role: 'authenticated' }
>

function asRecord(value: unknown): Record<string, unknown> {
    return value != null && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {}
}

function takeLibraryBrowseCursor(rows: HybridSearchRow[]): string | undefined {
    const cursor = asRecord(rows.at(-1)?.payload).libraryBrowseCursor
    if (typeof cursor !== 'string') {
        return undefined
    }
    for (const row of rows) {
        delete asRecord(row.payload).libraryBrowseCursor
    }
    return cursor
}

function unpackExcludedContentTypesScopeExpression(scopeExpression: unknown): {
    excludedContentTypes: string[]
    hasRemainingScope: boolean
} {
    if (scopeExpression == null) {
        return { excludedContentTypes: [], hasRemainingScope: false }
    }
    const expr = asRecord(scopeExpression)
    if (expr.type !== 'not') {
        return { excludedContentTypes: [], hasRemainingScope: true }
    }
    const child = asRecord(expr.child)
    if (
        child.type === 'contentType' &&
        typeof child.contentType === 'string' &&
        child.contentType.length > 0
    ) {
        return {
            excludedContentTypes: [child.contentType],
            hasRemainingScope: false,
        }
    }
    if (
        child.type === 'group' &&
        String(child.operator ?? 'OR').toUpperCase() === 'OR' &&
        Array.isArray(child.children) &&
        child.children.length > 0
    ) {
        const excluded: string[] = []
        for (const item of child.children) {
            const node = asRecord(item)
            if (
                node.type !== 'contentType' ||
                typeof node.contentType !== 'string' ||
                node.contentType.length === 0
            ) {
                return { excludedContentTypes: [], hasRemainingScope: true }
            }
            excluded.push(node.contentType)
        }
        return {
            excludedContentTypes: [...new Set(excluded)],
            hasRemainingScope: false,
        }
    }
    return { excludedContentTypes: [], hasRemainingScope: true }
}

/**
 * Matches the unfiltered saved-library browse scope that `memex_library_browse_page`
 * serves directly from `user_content_entities_browse_idx`.
 */
function resolveIndexedLibraryBrowseArgs(params: {
    userId: string
    prepared: PreparedSearchRequestBase
    searchFilters: SearchEntitiesFilters
    libraryBrowseCursor: string | null
}): DirectLibraryBrowsePageArgs | null {
    const { userId, prepared, searchFilters, libraryBrowseCursor } = params
    const { excludedContentTypes, hasRemainingScope } =
        unpackExcludedContentTypesScopeExpression(searchFilters.scopeExpression)
    if (
        hasRemainingScope ||
        Boolean(prepared.searchParams.queryText?.trim()) ||
        (prepared.searchParams.peopleSearchTerms?.length ?? 0) > 0 ||
        searchFilters.includeUserLibrary === false ||
        (searchFilters.viewIds?.length ?? 0) > 0 ||
        (searchFilters.contentEntityIds?.length ?? 0) > 0 ||
        (searchFilters.tag_ids?.length ?? 0) > 0 ||
        (searchFilters.contentTypes?.length ?? 0) > 0 ||
        (searchFilters.siteDomains?.length ?? 0) > 0 ||
        searchFilters.timeRange?.start != null ||
        searchFilters.timeRange?.end != null ||
        (searchFilters.sortBy ?? 'date-desc') !== 'date-desc' ||
        (searchFilters.dateBasis ?? 'saved').toLowerCase() !== 'saved'
    ) {
        return null
    }

    if (libraryBrowseCursor != null) {
        const slashIndex = libraryBrowseCursor.indexOf('/')
        const cursorCreatedAt =
            slashIndex > 0 ? libraryBrowseCursor.slice(0, slashIndex) : ''
        const cursorId =
            slashIndex > 0 ? libraryBrowseCursor.slice(slashIndex + 1) : ''
        if (!cursorCreatedAt || !isUuidString(cursorId)) {
            throw new Error('Invalid libraryBrowseCursor')
        }
        return {
            p_user_id: userId,
            p_excluded_content_types: excludedContentTypes,
            p_cursor_created_at: cursorCreatedAt,
            p_cursor_id: cursorId,
            p_offset: 0,
            p_limit: prepared.limit,
        }
    }

    return {
        p_user_id: userId,
        p_excluded_content_types: excludedContentTypes,
        p_cursor_created_at: null,
        p_cursor_id: null,
        p_offset: prepared.offset,
        p_limit: prepared.limit,
    }
}

function toAuthenticatedPgAuthContext(
    claims: Record<string, unknown> | null | undefined,
    userId: string,
): AuthenticatedPgAuthContext | null {
    if (
        !claims ||
        typeof claims !== 'object' ||
        Array.isArray(claims) ||
        claims.sub !== userId ||
        claims.role !== 'authenticated'
    ) {
        return null
    }
    return {
        role: 'authenticated',
        claims: claims as Record<string, unknown> & {
            sub: string
            role: 'authenticated'
        },
    }
}

/** The function runtime verified these claims before the handler ran. */
function resolveBrowseAuthContext(
    deps: FunctionHandlerDeps,
    userId: string,
): AuthenticatedPgAuthContext {
    const authContext = toAuthenticatedPgAuthContext(deps.authClaims, userId)
    if (!authContext)
        throw new Error('Library browse requires a signed-in session')
    return authContext
}

type LibraryBrowseWireEvent =
    | Exclude<SearchStreamEvent, { type: 'browse_tags' }>
    | {
          type: 'browse_tags'
          tags: CompactTagEntity[]
      }

/** A blank library page has no rewrite, ranking session, or usage-balance dependency. */
export async function streamLibraryBrowse(
    input: StreamSearchInput,
    deps: FunctionHandlerDeps,
    userId: string,
    emit: (event: LibraryBrowseWireEvent) => void,
    cancelled: () => boolean,
    serverRequest?: SearchServerRequest,
) {
    const preparationStartedAt = Date.now()
    const authContext = resolveBrowseAuthContext(deps, userId)
    const { directQueries } = deps.storage.search
    const prepared = await new SearchRequestPreparationLogic({
        userId,
        getTagIdsByName: (resolvedUserId, tagNames) =>
            directQueries.callGetTagIdsByNameDirect(
                { userId: resolvedUserId, tagNames },
                authContext,
            ),
    }).prepareSearchRequestBase(input)
    if (prepared.requiresServerSideSearchPrep)
        throw new Error('Library browse requires an empty query')
    const resolvedFilters =
        await deps.searchWorkflow.resolveSearchFilterViewKeywords({
            userId,
            filters: prepared.searchParams.filters,
        })

    const explicitContentEntityIds = resolvedFilters.contentEntityIds ?? []
    const namedEntityIds = [...new Set(resolvedFilters.namedEntityIds ?? [])]
    let scopedContentEntityIds = explicitContentEntityIds
    if (namedEntityIds.length > 0) {
        const namedEntityContentIds =
            await directQueries.callGetNamedEntityContentIdsDirect(
                {
                    p_user_id: userId,
                    p_named_entity_ids: namedEntityIds,
                },
                authContext,
            )
        if (namedEntityContentIds.length === 0) {
            scopedContentEntityIds = [EMPTY_CONTENT_ENTITY_FILTER_SENTINEL]
        } else if (explicitContentEntityIds.length === 0) {
            scopedContentEntityIds = namedEntityContentIds
        } else {
            const allowed = new Set(namedEntityContentIds)
            const intersected = explicitContentEntityIds.filter((id) =>
                allowed.has(id),
            )
            scopedContentEntityIds =
                intersected.length > 0
                    ? intersected
                    : [EMPTY_CONTENT_ENTITY_FILTER_SENTINEL]
        }
    }
    const searchFilters = canonicalizeSearchFilters(
        resolvedFilters,
        scopedContentEntityIds,
    )
    const indexedBrowseArgs = resolveIndexedLibraryBrowseArgs({
        userId,
        prepared,
        searchFilters,
        libraryBrowseCursor: input.libraryBrowseCursor ?? null,
    })
    const rpcPayload = indexedBrowseArgs
        ? null
        : (buildSearchRetrievalRpcPayload(
              'lexical_search_v2',
              {
                  ...prepared.searchParams,
                  filters: resolvedFilters,
              },
              searchFilters,
              {
                  includeNotes: input.includeNotes,
                  libraryBrowseCursor: input.libraryBrowseCursor ?? null,
                  streamBrowseDetails: true,
              },
          ) as DirectLexicalSearchArgs)
    const preparationMs = Date.now() - preparationStartedAt

    const retrievalStartedAt = Date.now()
    const rows = (await (indexedBrowseArgs
        ? directQueries.callLibraryBrowsePageDirect(
              indexedBrowseArgs,
              authContext,
          )
        : directQueries.callLexicalSearchV2Direct(
              rpcPayload!,
              authContext,
          ))) as HybridSearchRow[]
    const retrievalMs = Date.now() - retrievalStartedAt
    const nextLibraryBrowseCursor = takeLibraryBrowseCursor(rows)
    const { results } = mapHybridSearchRowsToContentEntities(
        rows,
        prepared.projection,
    )
    if (cancelled()) return
    const meta = {
        ...buildSearchMeta({
            offset: prepared.offset,
            limit: prepared.limit,
            returnedCount: results.length,
        }),
        nextLibraryBrowseCursor,
        nextOffset: prepared.offset + results.length,
        hasMore: results.length >= prepared.limit,
    }
    emit({ type: 'results', results, browseDetailsFollow: true, meta })

    const detail = async (
        name: Extract<
            SearchStreamEvent,
            { type: 'browse_detail_error' }
        >['detail'],
        load: () => Promise<LibraryBrowseWireEvent>,
    ) => {
        try {
            const event = await load()
            if (!cancelled()) emit(event)
        } catch (error) {
            if (cancelled()) return
            deps.services.backendSentry.captureException(error, {
                context: `stream-search:browse-${name}`,
            })
            emit({ type: 'browse_detail_error', detail: name })
        }
    }
    let hydrationMs: number | undefined
    if (results.length) {
        const hydrationStartedAt = Date.now()
        const pageIds = results.map((result) => result.id)
        const tagIds = results.flatMap((result) => result.tag_ids ?? [])
        const resultContentIds = [...new Set(pageIds.filter(isUuidString))]
        await Promise.all([
            detail('tags', async () => ({
                type: 'browse_tags',
                tags: (
                    await directQueries.callGetBrowseTagsDirect(
                        tagIds,
                        authContext,
                    )
                ).map((row) =>
                    serializeCompactTagEntity(mapTagRowToEntity(row), userId),
                ),
            })),
            detail('references', async () => {
                const refRows =
                    await directQueries.callGetBrowseReferencesDirect({
                        p_user_id: userId,
                        p_page_ids: pageIds,
                        p_include_notes: input.includeNotes ?? false,
                    })
                const { referencedEntities, referencesByContentEntityId } =
                    mapSearchReferenceRows(
                        refRows.map((row) => ({
                            ...row,
                            entity: { id: row.result_id },
                        })),
                        prepared.projection,
                    )
                const roots = new Set(pageIds)
                return {
                    type: 'browse_references',
                    referencedEntities: referencedEntities.filter(
                        (entity) => !roots.has(entity.id),
                    ),
                    referencesByResultId: referencesByContentEntityId,
                }
            }),
            detail('note_presence', async () => {
                const presenceRows =
                    await directQueries.callGetSearchResultNotePresenceDirect(
                        {
                            p_result_content_entity_ids: resultContentIds,
                            p_user_id: userId,
                        },
                        authContext,
                    )
                const notePresence: SearchResultNotePresenceByContentEntityId =
                    {}
                for (const row of presenceRows) {
                    const presence: SearchResultNotePresence = {
                        resultContentEntityId: row.result_content_entity_id,
                        ownHasAnnotations: row.own_has_annotations,
                        ownHasReferences: row.own_has_references,
                        ownHasReplies: row.own_has_replies,
                        othersHaveAnnotations: row.others_have_annotations,
                        othersHaveReferences: row.others_have_references,
                        othersHaveReplies: row.others_have_replies,
                    }
                    notePresence[presence.resultContentEntityId] = presence
                }
                return {
                    type: 'browse_note_presence',
                    notePresence,
                }
            }),
        ])
        hydrationMs = Date.now() - hydrationStartedAt
    }
    if (!cancelled()) {
        const serverTiming =
            serverRequest &&
            buildSearchServerTiming({
                request: serverRequest,
                phaseTimings: {
                    sessionSource: 'none',
                    preparationMs,
                    retrievalMs,
                    ...(hydrationMs != null ? { hydrationMs } : {}),
                },
            })
        emit({
            type: 'complete',
            meta: serverTiming ? { ...meta, serverTiming } : meta,
        })
    }
}
