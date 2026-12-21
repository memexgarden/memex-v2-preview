import {
    compactStreamChunkMatchContextsByResultId,
    filterDefinedChunkContextsByResultId,
} from './stream-chunk-contexts'
import type {
    FunctionHandlerDeps,
    SearchLogicDeps,
    SearchRequest,
} from '../../../functions/types'
import {
    compactSearchResultEntity,
    type DeferredSearchChunkContexts,
    MAX_STREAM_RESULT_CHUNK_MATCHES,
    normalizeSearchError,
    runSearchFlow,
    type SearchFlowInput,
} from '.'
import {
    isReadOnlyDemoSearch,
    resolveEffectiveSearchUser,
} from './resolve-effective-search-user'
import { streamLibraryBrowse } from './library-browse'
import { warmUpSearchConnections } from './stream-search-warm-up'
import type {
    SearchChunkContextsByResultId,
    SearchChunkMatchContextsByResultId,
    SearchContentRawOutput,
    SearchResultEntity,
} from '@app/common/features/cloud-functions/services/types'
import { serializeCompactTagEntity } from '@app/common/features/page-interactions/utils/compact-tag'
import {
    buildSearchServerTiming,
    resolveSearchRequestId,
    type SearchServerPhaseTimings,
    startSearchServerRequest,
} from './search-server-timing'

export type StreamSearchInput = SearchFlowInput & {
    streamLibraryBrowse?: boolean
    libraryBrowseCursor?: string
    viewIds?: string[]
    /** The client's id of this search action (UUID), kept on its query event. */
    searchRequestId?: string
    /** Sent by the public gateway's schedule or dashboard keep-alive to keep this function loaded. */
    warmUp?: boolean
    /**
     * Warm upstream connections and, for signed-in dashboards, the library
     * index. The anonymous gateway keep-alive only warms connections.
     */
    warmConnections?: boolean
}

function encodeLine(value: object): Uint8Array {
    return new TextEncoder().encode(JSON.stringify(value) + '\n')
}

const compactStreamResultEntity = compactSearchResultEntity

const buildStreamResultEntities = (
    output: SearchContentRawOutput,
): SearchResultEntity[] =>
    output.results.map((result) => {
        const chunkMatches = output.chunkMatchContextsByResultId[result.id]
        return {
            ...compactStreamResultEntity(result),
            ...(chunkMatches
                ? {
                      searchChunkMatches: chunkMatches.slice(
                          0,
                          MAX_STREAM_RESULT_CHUNK_MATCHES,
                      ),
                  }
                : {}),
        }
    })

export async function streamSearch(
    input: StreamSearchInput,
    deps: FunctionHandlerDeps,
    options?: {
        /** The search of a public shared search scope: no server timing. */
        isPublicSharedSearch?: boolean
    },
): Promise<Response> {
    deps.searchWorkflow.searchSessionStore.startInvalidation(deps)
    const serverRequest = options?.isPublicSharedSearch
        ? undefined
        : startSearchServerRequest(deps.searchWorkflow.functionRegion)
    if (input.warmUp === true) {
        if (input.warmConnections !== false) {
            await warmUpSearchConnections(deps)
        }
        return new Response(null, { status: 204 })
    }

    const publicToken = input.publicToken?.trim()
    if (publicToken) {
        const publicAccessContext =
            await deps.sharingAccessWorkflow.resolvePublicSharedAccessContext({
                deps,
                publicToken,
            })

        if (publicAccessContext.resourceType === 'search_scope') {
            const sharedSearchInput =
                deps.sharingAccessWorkflow.buildSharedSearchInput({
                    definition: publicAccessContext.searchDefinition,
                    refinement: {
                        tag_ids: input.tag_ids,
                        contentTypes: input.contentTypes,
                        timeRange: input.timeRange,
                        sortBy: input.sortBy,
                        offset: input.offset,
                        limit: input.limit,
                        includeNotes: input.includeNotes,
                    },
                })

            return streamSearch(
                {
                    ...sharedSearchInput,
                    searchMode: input.searchMode,
                    enableExperimentalCoverageRanking:
                        input.enableExperimentalCoverageRanking,
                    // A visitor's search stores no result list for the owner.
                    persistSearchSession: false,
                },
                {
                    ...deps,
                    userId: publicAccessContext.ownerUserId,
                },
                { isPublicSharedSearch: true },
            )
        }

        if (publicAccessContext.resourceType === 'view') {
            return streamRawSearchOutput(
                await deps.searchRuntimeWorkflow.executeViewSearch(deps, {
                    token: publicToken,
                    query: input.query,
                    tagIds: input.tag_ids,
                    contentTypes: input.contentTypes,
                    timeRange: input.timeRange,
                    sortBy: input.sortBy,
                    offset: input.offset,
                    limit: input.limit,
                }),
            )
        }

        throw new Error('Public token is not valid for streamed search')
    }

    const effectiveSearchUser = await resolveEffectiveSearchUser({
        deps,
        twitterBotDashboardTid: input.twitterBotDashboardTid,
        demoSlug: input.demoSlug,
    })
    const userId = effectiveSearchUser.effectiveUserId
    if (!userId) {
        if (
            !input.twitterBotDashboardTid?.trim() &&
            !input.demoSlug?.trim() &&
            input.viewIds?.length === 1
        ) {
            const publicViewId = input.viewIds[0]?.trim()
            if (publicViewId) {
                return streamRawSearchOutput(
                    await deps.searchRuntimeWorkflow.executeViewSearch(deps, {
                        viewId: publicViewId,
                        query: input.query,
                        tagIds: input.tag_ids,
                        contentTypes: input.contentTypes,
                        timeRange: input.timeRange,
                        sortBy: input.sortBy,
                        offset: input.offset,
                        limit: input.limit,
                    }),
                )
            }
        }
        throw new Error('User not authenticated')
    }
    const isTwitterBotPreview = effectiveSearchUser.isTwitterBotPreview
    const isDemoSearch =
        'isDemo' in effectiveSearchUser && effectiveSearchUser.isDemo === true
    const effectiveDeps: FunctionHandlerDeps = {
        ...deps,
        userId,
    }
    if (input.viewIds?.length) {
        await deps.searchRuntimeWorkflow.assertViewsAccessible(
            effectiveDeps,
            input.viewIds,
        )
    }

    let cancelled = false
    const stream = new ReadableStream({
        cancel() {
            cancelled = true
        },
        start(controller) {
            void (async () => {
                let buildSearchSession: (() => Promise<void>) | undefined
                let deferredChunkContextsPromise:
                    | Promise<DeferredSearchChunkContexts>
                    | undefined
                let searchPhaseTimings: SearchServerPhaseTimings | undefined
                try {
                    if (
                        input.streamLibraryBrowse === true &&
                        !options?.isPublicSharedSearch &&
                        !isDemoSearch &&
                        !isTwitterBotPreview &&
                        deps.userId === userId
                    ) {
                        await streamLibraryBrowse(
                            input,
                            effectiveDeps,
                            userId,
                            (event) => controller.enqueue(encodeLine(event)),
                            () => cancelled,
                            serverRequest,
                        )
                        return
                    }
                    const output = await runSearchFlow(input, effectiveDeps, {
                        userId,
                        compactCards: true,
                        isDemoSearch,
                        isTwitterBotPreview,
                        isPublicSharedSearch: options?.isPublicSharedSearch,
                        onSearchSessionBuild: (build) => {
                            buildSearchSession = build
                        },
                        onDeferredChunkContexts: (promise) => {
                            deferredChunkContextsPromise = promise
                        },
                        onServerTimings: (timings) => {
                            searchPhaseTimings = timings
                        },
                    })
                    const serverTiming =
                        serverRequest &&
                        buildSearchServerTiming({
                            request: serverRequest,
                            output,
                            phaseTimings: searchPhaseTimings,
                        })

                    const compactTagOwnerUserId =
                        !options?.isPublicSharedSearch &&
                        !isDemoSearch &&
                        !isTwitterBotPreview &&
                        deps.userId === userId &&
                        (deps.authClaims === undefined
                            ? true
                            : typeof deps.authClaims?.sub === 'string' &&
                              deps.authClaims.sub === userId)
                            ? userId
                            : undefined

                    if (cancelled) return
                    enqueueRawSearchResults(
                        controller,
                        output,
                        compactTagOwnerUserId,
                    )

                    if (deferredChunkContextsPromise) {
                        try {
                            const deferredChunkContexts =
                                await deferredChunkContextsPromise
                            const compactedChunkMatchContextsByResultId =
                                compactStreamChunkMatchContextsByResultId(
                                    deferredChunkContexts.chunkMatchContextsByResultId,
                                )
                            const chunkContextsByResultId =
                                filterDefinedChunkContextsByResultId(
                                    deferredChunkContexts.chunkContextsByResultId,
                                )
                            const hasChunkMatchContexts =
                                Object.keys(
                                    compactedChunkMatchContextsByResultId,
                                ).length > 0
                            const hasChunkContexts =
                                Object.keys(chunkContextsByResultId).length > 0

                            if (
                                !cancelled &&
                                (hasChunkMatchContexts || hasChunkContexts)
                            ) {
                                enqueueRawSearchChunkContexts(controller, {
                                    chunkContextsByResultId: hasChunkContexts
                                        ? chunkContextsByResultId
                                        : undefined,
                                    chunkMatchContextsByResultId:
                                        hasChunkMatchContexts
                                            ? compactedChunkMatchContextsByResultId
                                            : undefined,
                                    meta: {
                                        offset: output.meta.offset,
                                        limit: output.meta.limit,
                                    },
                                })
                            }
                        } catch (chunkContextError) {
                            effectiveDeps.services.logger.error(
                                '[stream-search] Deferred chunk context loading failed',
                                { error: chunkContextError },
                            )
                            try {
                                effectiveDeps.services?.backendSentry?.captureException(
                                    chunkContextError instanceof Error
                                        ? chunkContextError
                                        : new Error(
                                              normalizeSearchError(
                                                  chunkContextError,
                                              ),
                                          ),
                                    {
                                        context:
                                            'stream-search:deferred-chunk-contexts',
                                    },
                                )
                            } catch (captureError) {
                                effectiveDeps.services.logger.warn(
                                    '[stream-search] Failed to capture deferred chunk context error',
                                    { error: captureError },
                                )
                            }
                        }
                    }

                    if (cancelled) return
                    enqueueRawSearchCompletion(
                        controller,
                        serverTiming
                            ? { ...output.meta, serverTiming }
                            : output.meta,
                    )
                    if (!isDemoSearch && !isReadOnlyDemoSearch(effectiveDeps)) {
                        void recordSearchOutputTrace({
                            input,
                            output,
                            deps: effectiveDeps,
                            userId,
                        })
                    }
                } catch (error) {
                    if (!cancelled && input.streamLibraryBrowse === true) {
                        deps.services.backendSentry.captureException(error, {
                            context: 'stream-search:library-browse',
                        })
                    }
                    if (!cancelled)
                        controller.enqueue(
                            encodeLine({ error: normalizeSearchError(error) }),
                        )
                } finally {
                    if (!cancelled) controller.close()
                    // A building session may already have waiters even if its
                    // originating stream was cancelled before completion.
                    if (buildSearchSession) {
                        const task = buildSearchSession()
                        effectiveDeps.services.edgeRuntime.getWaitUntil()?.(
                            task,
                        )
                    }
                }
            })()
        },
    })

    return new Response(stream, {
        headers: {
            'Content-Type': 'application/x-ndjson',
        },
    })
}

export class StreamSearchLogic {
    constructor(private readonly deps: SearchLogicDeps) {}

    execute(input: StreamSearchInput, request: SearchRequest) {
        return streamSearch(input, { ...request, ...this.deps })
    }
}

async function recordSearchOutputTrace(params: {
    input: StreamSearchInput
    output: SearchContentRawOutput
    deps: FunctionHandlerDeps
    userId: string
}): Promise<void> {
    try {
        const searchRequestId = resolveSearchRequestId(
            params.input.searchRequestId,
            params.deps,
        )
        let userQueryEventId = params.output.meta.searchQueryEventId
        if (!params.input.searchSessionId) {
            const { recordUserQueryEvent } = params.deps.searchRuntimeWorkflow
            userQueryEventId = await recordUserQueryEvent(
                {
                    type:
                        (params.input.searchMode ?? 'hybrid') === 'lexical'
                            ? 'search-fts'
                            : 'search-ai',
                    userId: params.userId,
                    query: params.input.query,
                    appliedFilters: {
                        tagName: params.input.tagName,
                        tagId: params.input.tagId,
                        tag: params.input.tag,
                        tag_ids: params.input.tag_ids,
                        tagMatchStrategy: params.input.tagMatchStrategy,
                        dateFrom: params.input.dateFrom,
                        dateTo: params.input.dateTo,
                        timeRange: params.input.timeRange,
                        dateBasis: params.input.dateBasis,
                        contentTypes: params.input.contentTypes,
                        siteDomains: params.input.siteDomains,
                        contentEntityIds: params.input.contentEntityIds,
                        viewIds: params.input.viewIds,
                        scopeExpression: params.input.scopeExpression,
                        includeUserLibrary: params.input.includeUserLibrary,
                        sortBy: params.input.sortBy,
                    },
                    results: params.output.results,
                    searchRequestId,
                },
                params.deps,
            )

            if (userQueryEventId && params.output.meta.searchSessionId) {
                params.deps.searchWorkflow.searchSessionStore.attachQueryEvent(
                    params.userId,
                    params.output.meta.searchSessionId,
                    userQueryEventId,
                )
            }
        }
    } catch (trackingError) {
        params.deps.services.backendSentry.captureException(trackingError, {
            context: 'stream-search:record-query-event',
        })
        params.deps.services.logger.error(
            '[stream-search] Failed to record query event',
            { error: trackingError },
        )
    }
}

function streamRawSearchOutput(output: SearchContentRawOutput): Response {
    const stream = new ReadableStream({
        start(controller) {
            enqueueRawSearchOutput(controller, output)
            controller.close()
        },
    })

    return new Response(stream, {
        headers: {
            'Content-Type': 'application/x-ndjson',
        },
    })
}

function enqueueRawSearchOutput(
    controller: ReadableStreamDefaultController<Uint8Array>,
    output: SearchContentRawOutput,
): void {
    enqueueRawSearchResults(controller, output)
    enqueueRawSearchCompletion(controller, output.meta)
}

function enqueueRawSearchResults(
    controller: ReadableStreamDefaultController<Uint8Array>,
    output: SearchContentRawOutput,
    ownerUserId?: string,
): void {
    controller.enqueue(
        encodeLine({
            type: 'results',
            results: buildStreamResultEntities(output),
            referencesByResultId: output.referencesByResultId,
            referencedEntities: output.referencedEntities.map(
                compactStreamResultEntity,
            ),
            referencedTags: output.referencedTags.map((tag) =>
                serializeCompactTagEntity(tag, ownerUserId),
            ),
            meta: {
                offset: output.meta.offset,
                limit: output.meta.limit,
                returnedCount: output.meta.returnedCount,
                hasMore: output.meta.hasMore,
                nextOffset: output.meta.nextOffset,
                searchSessionId: output.meta.searchSessionId,
                searchSessionExpiresAt: output.meta.searchSessionExpiresAt,
                searchSessionReused: output.meta.searchSessionReused,
                ...('searchSessionRebuilt' in output.meta
                    ? { searchSessionRebuilt: output.meta.searchSessionRebuilt }
                    : {}),
                searchRewriteStatus: output.meta.searchRewriteStatus,
                searchRewriteWarning: output.meta.searchRewriteWarning,
                searchQualityWarning: output.meta.searchQualityWarning,
                searchPaginationWarning: output.meta.searchPaginationWarning,
            },
        }),
    )
}

function enqueueRawSearchChunkContexts(
    controller: ReadableStreamDefaultController<Uint8Array>,
    payload: {
        chunkContextsByResultId?: SearchChunkContextsByResultId
        chunkMatchContextsByResultId?: SearchChunkMatchContextsByResultId
        meta?: Pick<SearchContentRawOutput['meta'], 'offset' | 'limit'>
    },
): void {
    controller.enqueue(
        encodeLine({
            type: 'chunk_contexts',
            ...(payload.chunkContextsByResultId
                ? { chunkContextsByResultId: payload.chunkContextsByResultId }
                : {}),
            ...(payload.chunkMatchContextsByResultId
                ? {
                      chunkMatchContextsByResultId:
                          payload.chunkMatchContextsByResultId,
                  }
                : {}),
            ...(payload.meta ? { meta: payload.meta } : {}),
        }),
    )
}

function enqueueRawSearchCompletion(
    controller: ReadableStreamDefaultController<Uint8Array>,
    meta: SearchContentRawOutput['meta'],
): void {
    controller.enqueue(
        encodeLine({
            type: 'complete',
            meta,
        }),
    )
    controller.enqueue(encodeLine({ done: true }))
}
