import type { SearchContentRawOutput } from '@app/common/features/cloud-functions/services/types'
import type { SearchServerTiming } from '@app/common/features/search/performance-types'
import { isUuidString } from '@app/common/features/page-interactions/id-policy'
import type { FunctionHandlerDeps } from '../../../functions/types'

export type SearchServerPhaseTimings = Pick<
    SearchServerTiming,
    | 'preparationMs'
    | 'rewriteMs'
    | 'classificationMs'
    | 'namedEntityMs'
    | 'embeddingMs'
    | 'retrievalMs'
    | 'rerankMs'
    | 'hydrationMs'
    | 'sessionSource'
    | 'sessionMs'
>

export type SearchServerRequest = {
    functionRegion: string | null
    startedAt: number
    coldStart: boolean
}

// Lives as long as the function instance, so the first request it counts is
// the instance's cold start.
let handledSearchRequestCount = 0

/** Call once at the start of every request the search function handles. */
export const startSearchServerRequest = (
    functionRegion: string | null,
): SearchServerRequest => {
    handledSearchRequestCount += 1
    return {
        functionRegion,
        startedAt: Date.now(),
        coldStart: handledSearchRequestCount === 1,
    }
}

/** Call when the search output is ready, before it is encoded. */
export const buildSearchServerTiming = (params: {
    request: SearchServerRequest
    output?: Pick<SearchContentRawOutput, 'meta'>
    phaseTimings?: SearchServerPhaseTimings
}): SearchServerTiming => {
    const {
        preparationMs,
        rewriteMs,
        classificationMs,
        namedEntityMs,
        embeddingMs,
        retrievalMs,
        rerankMs,
        hydrationMs,
    } = params.phaseTimings ?? {}
    return {
        functionRegion: params.request.functionRegion,
        coldStart: params.request.coldStart,
        sessionReused: params.output?.meta.searchSessionReused === true,
        sessionSource: params.phaseTimings?.sessionSource ?? 'none',
        sessionMs: params.phaseTimings?.sessionMs,
        totalMs: Date.now() - params.request.startedAt,
        ...(preparationMs != null ? { preparationMs } : {}),
        ...(rewriteMs != null ? { rewriteMs } : {}),
        ...(classificationMs != null ? { classificationMs } : {}),
        ...(namedEntityMs != null ? { namedEntityMs } : {}),
        ...(embeddingMs != null ? { embeddingMs } : {}),
        ...(retrievalMs != null ? { retrievalMs } : {}),
        ...(rerankMs != null ? { rerankMs } : {}),
        ...(hydrationMs != null ? { hydrationMs } : {}),
    }
}

/** Receives the preparation, rewrite, and classification time of one preparation pass. */
export type SearchPreparationTimingsCallback = (timings: {
    preparationMs: number
    rewriteMs?: number
    classificationMs?: number
}) => void

/**
 * Sums the preparation, rewrite, and classification time of every preparation
 * pass of one request, such as the first pass and the escalation of the
 * rewrite gate.
 */
export const createSearchPreparationTimingsRecorder = () => {
    let preparationMs: number | undefined
    let rewriteMs: number | undefined
    let classificationMs: number | undefined
    const record: SearchPreparationTimingsCallback = (timings) => {
        preparationMs = (preparationMs ?? 0) + timings.preparationMs
        if (timings.rewriteMs != null) {
            rewriteMs = (rewriteMs ?? 0) + timings.rewriteMs
        }
        if (timings.classificationMs != null) {
            classificationMs =
                (classificationMs ?? 0) + timings.classificationMs
        }
    }
    return {
        record,
        read: (): Pick<
            SearchServerPhaseTimings,
            'preparationMs' | 'rewriteMs' | 'classificationMs'
        > => ({ preparationMs, rewriteMs, classificationMs }),
    }
}

/** Receives the embedding and retrieval time of one search execution. */
export type SearchExecutionTimingsCallback = (timings: {
    embeddingMs: number
    retrievalMs: number
}) => void

/**
 * Sums the embedding and retrieval time of every search execution of one
 * request, such as the first pass and the escalation of the rewrite gate.
 */
export const createSearchExecutionTimingsRecorder = () => {
    let embeddingMs: number | undefined
    let retrievalMs: number | undefined
    const record: SearchExecutionTimingsCallback = (timings) => {
        embeddingMs = (embeddingMs ?? 0) + timings.embeddingMs
        retrievalMs = (retrievalMs ?? 0) + timings.retrievalMs
    }
    return {
        record,
        read: (): Pick<
            SearchServerPhaseTimings,
            'embeddingMs' | 'retrievalMs'
        > => ({ embeddingMs, retrievalMs }),
    }
}

/**
 * The client's id of the search action, when it is a UUID. Any other value is
 * reported and dropped; the search goes on without it.
 */
export const resolveSearchRequestId = (
    searchRequestId: string | undefined,
    deps: Pick<FunctionHandlerDeps, 'services'>,
): string | undefined => {
    if (searchRequestId == null) {
        return undefined
    }
    if (isUuidString(searchRequestId)) {
        return searchRequestId
    }
    deps.services.backendSentry.captureException(
        new Error(
            'stream-search received a searchRequestId that is not a UUID',
        ),
        {
            context: 'stream-search:invalid-search-request-id',
            extras: {
                searchRequestIdType: typeof searchRequestId,
            },
        },
    )
    return undefined
}
