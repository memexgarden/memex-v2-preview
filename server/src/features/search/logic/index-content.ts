import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import { reportAsyncEnrichmentIssue } from '../../../utils/async-enrichment-error-reporting'
import { getErrorMessage } from '../../../functions/utils/error-message'
import { fetchWithInFilter } from '../indexing/shared/in-filter'
import type {
    IndexContentPayload,
    IndexContentResult,
} from './index-content-worker'
import {
    fetchIndexingRow,
    normalizeIndexContentPayload,
} from '../indexing/shared/target'
import type { ContentEntityRow } from '../../../utils/content-entity'
import { ContentProcessingPendingError } from '../../content-processing/types'
import { toCommonJson } from '../../core/utils/to-common-json'
import { triggerAutoTagContentBestEffort } from '../../../functions/internal-invoke'
import { backgroundWorkerServiceAuth } from '../../../functions/background-worker-service-auth'

export type {
    IndexContentPayload,
    IndexContentResult,
} from './index-content-worker'

export const indexContentOptions: FunctionHandlerOptions = {
    requiresAuth: true,
    oauthExposure: false,
    serviceAuth: backgroundWorkerServiceAuth,
}

const INDEXING_DONE_STATUS = 'indexing-done'
const RESUME_INDEXING_STALENESS_MS = 6 * 60 * 1000
const INDEXING_FINALIZATION_LEASE_MS = 10 * 60_000
let quotedTweetIndexPollIntervalMs = 5_000
let quotedTweetIndexPollTimeoutMs = 5 * 60 * 1_000

export function setQuotedTweetIndexWaitConfigForTests(params?: {
    pollIntervalMs?: number
    timeoutMs?: number
}): void {
    quotedTweetIndexPollIntervalMs = params?.pollIntervalMs ?? 5_000
    quotedTweetIndexPollTimeoutMs = params?.timeoutMs ?? 5 * 60 * 1_000
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === 'object' && !Array.isArray(value)
}

function getQuotedContentEntityId(row: ContentEntityRow): string | null {
    if (!isObjectRecord(row.metadata)) {
        return null
    }

    if (
        row.type === 'twitter' &&
        typeof row.metadata.quote_tweet === 'string' &&
        row.metadata.quote_tweet.trim().length > 0
    ) {
        return row.metadata.quote_tweet
    }

    if (
        row.type === 'linkedin' &&
        typeof row.metadata.quote_post === 'string' &&
        row.metadata.quote_post.trim().length > 0
    ) {
        return row.metadata.quote_post
    }

    return null
}

async function waitForQuotedContentIndexing(params: {
    deps: FunctionHandlerDeps
    quotedContentEntityId: string
}): Promise<void> {
    const deadline = Date.now() + quotedTweetIndexPollTimeoutMs

    while (true) {
        const quotedContentRow = await fetchIndexingRow(
            params.deps,
            params.quotedContentEntityId,
        )
        const quotedStatus = quotedContentRow?.lifecycle_status

        if (quotedStatus === INDEXING_DONE_STATUS) {
            return
        }

        if (Date.now() >= deadline) {
            throw new Error(
                `Timed out waiting for quoted content ${params.quotedContentEntityId} indexing completion`,
            )
        }

        await new Promise((resolve) =>
            setTimeout(resolve, quotedTweetIndexPollIntervalMs),
        )
    }
}

async function attachQuotedContentSelectorsToRoot(params: {
    deps: FunctionHandlerDeps
    rootContentEntityId: string
    quotedContentEntityId: string
}): Promise<void> {
    await waitForQuotedContentIndexing({
        deps: params.deps,
        quotedContentEntityId: params.quotedContentEntityId,
    })

    await params.deps.storage.pageInteractions.upsertContentEntityRelationship({
        sourceContentId: params.rootContentEntityId,
        targetContentId: params.quotedContentEntityId,
        relationshipType: 'reference',
    })
    await params.deps.pageInteractionsRuntimeWorkflow.syncSearchContentUserIds({
        deps: params.deps,
        contentId: params.quotedContentEntityId,
    })

    const relatedSourceIds = [
        ...new Set(
            (
                await params.deps.storage.search.getRelationshipSources(
                    params.quotedContentEntityId,
                )
            ).filter(
                (id): id is string =>
                    typeof id === 'string' && id.trim().length > 0,
            ),
        ),
    ]
    if (relatedSourceIds.length === 0) {
        return
    }

    const selectorRows = await fetchWithInFilter({
        ids: relatedSourceIds,
        fetchByIds: async (sourceIds) => {
            return (
                await params.deps.storage.search.getSelectorRows(sourceIds)
            ).map((row) => ({ id: row.id }))
        },
    })

    const selectorIds = [
        ...new Set(
            (selectorRows ?? [])
                .map((row) => row.id)
                .filter(
                    (id): id is string =>
                        typeof id === 'string' && id.trim().length > 0,
                ),
        ),
    ]

    for (const selectorId of selectorIds) {
        await params.deps.storage.pageInteractions.upsertContentEntityRelationship(
            {
                sourceContentId: selectorId,
                targetContentId: params.rootContentEntityId,
            },
        )
    }
}

function scheduleQuotedContentSelectorsAttachment(params: {
    deps: FunctionHandlerDeps
    rootContentEntityId: string
    quotedContentEntityId: string
    contentType: string
    userId?: string | null
}): void {
    const attachmentPromise = attachQuotedContentSelectorsToRoot(params).catch(
        async (error) => {
            reportAsyncEnrichmentIssue({
                backendSentry: params.deps.services.backendSentry,
                error,
                contentType: params.contentType,
                stage: 'quoted-content-selector-attachment',
                entityId: params.rootContentEntityId,
                userId: params.userId,
                extras: {
                    quotedContentEntityId: params.quotedContentEntityId,
                },
            })
            params.deps.services.logger.warn(
                'Quoted content selector attachment did not complete',
                {
                    rootContentEntityId: params.rootContentEntityId,
                    quotedContentEntityId: params.quotedContentEntityId,
                    error:
                        error instanceof Error
                            ? error
                            : await getErrorMessage(error),
                },
            )
        },
    )

    params.deps.backgroundTaskTracker?.track({
        functionName: 'index-content',
        promise: attachmentPromise,
        contextLabel: 'index-content:quoted-content-selector-attachment',
        payload: {
            rootContentEntityId: params.rootContentEntityId,
            quotedContentEntityId: params.quotedContentEntityId,
        },
    })

    const waitUntil = params.deps.services.edgeRuntime.getWaitUntil()
    if (waitUntil) {
        waitUntil(attachmentPromise)
        return
    }

    void attachmentPromise
}

let workerModulePromise: Promise<
    typeof import('./index-content-worker.js')
> | null = null

async function getWorkerModule() {
    if (!workerModulePromise) {
        workerModulePromise = import('./index-content-worker.js')
    }

    return workerModulePromise
}

async function finalizeContentIndexing(params: {
    deps: FunctionHandlerDeps
    entityId?: string
    processingRequestId?: string
    contentType?: string
    userId?: string | null
    result: IndexContentResult
    forceFinalization?: boolean
    resumeContinuation?: () => Promise<void>
}): Promise<IndexContentResult> {
    const {
        deps,
        entityId,
        processingRequestId,
        contentType,
        result,
        forceFinalization,
    } = params
    if (result.success && processingRequestId) {
        let claimed = false
        for (let attempt = 0; attempt < 3; attempt += 1) {
            const request =
                await deps.storage.contentProcessing.loadRequest(
                    processingRequestId,
                )
            if (!request)
                throw new Error('Indexing processing request no longer exists')
            if (
                request.indexing_status === 'completed' ||
                request.indexing_status === 'skipped'
            )
                return result
            if (request.indexing_status === 'failed')
                throw new Error(
                    request.last_error_message ??
                        'Indexing processing request failed',
                )
            const payload = isObjectRecord(request.result_payload)
                ? request.result_payload
                : {}
            const finalization = isObjectRecord(payload.indexingFinalization)
                ? payload.indexingFinalization
                : {}
            const startedAt =
                typeof finalization.startedAt === 'string'
                    ? Date.parse(finalization.startedAt)
                    : 0
            if (
                !forceFinalization &&
                finalization.indexingStartedAt ===
                    request.indexing_started_at &&
                Date.now() - startedAt < INDEXING_FINALIZATION_LEASE_MS
            )
                break
            claimed =
                await deps.storage.contentProcessing.updateRequestIfUnchanged({
                    requestId: processingRequestId,
                    updatedAt: request.updated_at,
                    patch: {
                        result_payload: toCommonJson({
                            ...payload,
                            indexingFinalization: {
                                startedAt: new Date().toISOString(),
                                indexingStartedAt: request.indexing_started_at,
                            },
                        }),
                    },
                })
            if (claimed) break
        }
        if (!claimed)
            throw new ContentProcessingPendingError(
                'Indexing finalization is already being coordinated',
                processingRequestId,
                'indexing',
                INDEXING_FINALIZATION_LEASE_MS,
            )
    }
    await params.resumeContinuation?.()
    const embeddingIssue = result.embeddingIssue
    const handlerRan =
        result.ftsUpdated !== undefined || result.embeddingUpdated !== undefined

    const hasEmbeddingFailure =
        embeddingIssue?.status === 'failed' ||
        embeddingIssue?.status === 'partial'

    if (result.success && entityId && handlerRan && !hasEmbeddingFailure) {
        await deps.storage.pageInteractions.setContentEntityMetadataStatus({
            contentEntityId: entityId,
            status: INDEXING_DONE_STATUS,
        })
    }

    if (result.success && entityId && processingRequestId) {
        await deps.searchRuntimeWorkflow.markContentProcessingStageCompleted({
            deps,
            requestId: processingRequestId,
            stage: 'indexing',
            contentEntityId: entityId,
            contentType: contentType ?? null,
            completeOverall: false,
            resultPatch: {
                indexing: {
                    success: result.success,
                    message: result.message,
                    ftsUpdated: result.ftsUpdated,
                    embeddingUpdated: result.embeddingUpdated,
                    embeddingIssue,
                },
            },
        })
    }

    return embeddingIssue ? { ...result, embeddingIssue } : result
}

async function runResumeContinuation(params: {
    deps: FunctionHandlerDeps
    processingRequestId: string
    indexedRow: ContentEntityRow
    userId: string | null
}): Promise<void> {
    const { deps, processingRequestId, indexedRow, userId } = params
    let continuation =
        await deps.storage.contentProcessing.loadRequest(processingRequestId)
    if (
        continuation?.enrichment_status === 'running' &&
        ['enrichment-done', INDEXING_DONE_STATUS].includes(
            String(indexedRow.lifecycle_status),
        )
    ) {
        await deps.searchRuntimeWorkflow.markContentProcessingStageCompleted({
            deps,
            requestId: processingRequestId,
            stage: 'enrichment',
            preserveCurrentStage: true,
            resultPatch: {
                enrichment: { success: true, resumed: true },
            },
        })
        continuation =
            await deps.storage.contentProcessing.loadRequest(
                processingRequestId,
            )
    }
    if (continuation?.auto_tagging_status === 'pending') {
        if (indexedRow.type === 'selector') {
            await deps.searchRuntimeWorkflow.markContentProcessingStageSkipped({
                deps,
                requestId: processingRequestId,
                stage: 'auto_tagging',
            })
        } else {
            await triggerAutoTagContentBestEffort(
                deps,
                {
                    content_entity_id: indexedRow.id,
                    content_type: indexedRow.type,
                    user_id: userId ?? undefined,
                    processing_request_id: processingRequestId,
                },
                'index-content:resume-auto-tag-content',
            )
            const resumed =
                await deps.storage.contentProcessing.loadRequest(
                    processingRequestId,
                )
            if (
                !resumed ||
                !['completed', 'skipped', 'failed'].includes(
                    resumed.auto_tagging_status,
                )
            )
                throw new ContentProcessingPendingError(
                    'Auto-tagging continuation has not finished',
                    processingRequestId,
                    'indexing',
                    INDEXING_FINALIZATION_LEASE_MS,
                )
        }
    }
    await deps.pageInteractionsRuntimeWorkflow.failureInbox.clearAsyncIngestionFailure(
        { entityId: indexedRow.id },
    )
}

export async function resumeContentIndexing(params: {
    deps: FunctionHandlerDeps
    processingRequestId: string
    ignoreStaleness?: boolean
    rerunIncomplete?: boolean
}): Promise<boolean> {
    const { deps, processingRequestId } = params
    const request =
        await deps.storage.contentProcessing.loadRequest(processingRequestId)
    if (
        !request ||
        request.overall_status !== 'running' ||
        !request.content_entity_id
    ) {
        return false
    }

    const isIndexingPendingReady =
        params.rerunIncomplete === true &&
        request.fetch_status === 'completed' &&
        (request.enrichment_status === 'completed' ||
            request.enrichment_status === 'skipped') &&
        request.indexing_status === 'pending'

    if (request.indexing_status !== 'running' && !isIndexingPendingReady) {
        return false
    }

    if (
        !params.ignoreStaleness &&
        Date.now() - Date.parse(request.updated_at) <
            RESUME_INDEXING_STALENESS_MS
    ) {
        return false
    }

    const indexedRow = await fetchIndexingRow(deps, request.content_entity_id)
    if (!indexedRow) return false

    const payload = isObjectRecord(request.result_payload)
        ? request.result_payload
        : {}
    const checkpoint = isObjectRecord(payload.indexingCheckpoint)
        ? payload.indexingCheckpoint
        : null
    const chunkSummary =
        await deps.storage.search.getContentEmbeddingQueueSummary({
            entityId: indexedRow.id,
        })

    const hasValidCheckpoint =
        request.indexing_status === 'running' &&
        checkpoint != null &&
        isObjectRecord(checkpoint.result) &&
        checkpoint.result.success === true &&
        typeof checkpoint.result.embeddingUpdated === 'boolean' &&
        chunkSummary.active === 0 &&
        chunkSummary.failed === 0 &&
        chunkSummary.cancelled === 0

    const canAdoptCompletedChunks =
        request.indexing_status === 'running' &&
        checkpoint == null &&
        chunkSummary.active === 0 &&
        chunkSummary.total > 0 &&
        chunkSummary.failed === 0 &&
        chunkSummary.cancelled === 0 &&
        ['enrichment-done', INDEXING_DONE_STATUS].includes(
            String(indexedRow.lifecycle_status),
        )

    if (!hasValidCheckpoint && !canAdoptCompletedChunks) {
        if (!params.rerunIncomplete) {
            return false
        }

        await indexContent(
            {
                content_entity_id: indexedRow.id,
                type: request.content_type ?? indexedRow.type,
                user_id: request.user_id ?? undefined,
                processing_request_id: processingRequestId,
                force: true,
            },
            deps,
        )
        await runResumeContinuation({
            deps,
            processingRequestId,
            indexedRow,
            userId: request.user_id,
        })
        deps.services.logger.warn(
            '[index-content] re-ran unfinished indexing',
            { processingRequestId, entityId: indexedRow.id },
        )
        return true
    }

    const result: IndexContentResult = hasValidCheckpoint
        ? {
              ...(checkpoint.result as IndexContentResult),
              message: 'Resumed persisted indexing completion',
          }
        : {
              success: true,
              ftsUpdated: false,
              embeddingUpdated: true,
              message: 'Recovered completed chunk indexing',
          }

    await finalizeContentIndexing({
        deps,
        entityId: indexedRow.id,
        processingRequestId,
        contentType: indexedRow.type,
        userId: request.user_id,
        result,
        forceFinalization: params.ignoreStaleness,
        resumeContinuation: () =>
            runResumeContinuation({
                deps,
                processingRequestId,
                indexedRow,
                userId: request.user_id,
            }),
    })
    deps.services.logger.warn('[index-content] resumed indexing completion', {
        processingRequestId,
        entityId: indexedRow.id,
    })
    return true
}

/**
 * Both runtimes set `isServiceRequest: false` for a request that authenticated
 * as a user. Such a caller may reindex an entity they own, and every other
 * payload field is reserved for internal callers.
 */
async function scopeIndexRequestToCaller(
    payload: IndexContentPayload,
    deps: FunctionHandlerDeps,
): Promise<IndexContentPayload | null> {
    const { entityId, force } = normalizeIndexContentPayload(payload)
    const row = entityId ? await fetchIndexingRow(deps, entityId) : null
    if (!deps.userId || row?.user_id !== deps.userId) {
        return null
    }

    return { content_entity_id: entityId, force }
}

export async function indexContent(
    requestPayload: IndexContentPayload,
    deps: FunctionHandlerDeps,
): Promise<IndexContentResult> {
    const payload =
        deps.isServiceRequest === false
            ? await scopeIndexRequestToCaller(requestPayload, deps)
            : requestPayload
    if (!payload) {
        return { success: true, message: 'Content not found' }
    }

    const worker = await getWorkerModule()
    const payloadWithCleanup = payload as IndexContentPayload & {
        cleanup_on_failure?: boolean
        user_id?: string
        entity_id?: string
        content_entity_id?: string
        processing_request_id?: string
    }
    const entityId =
        payloadWithCleanup.entity_id ?? payloadWithCleanup.content_entity_id
    const processingRequestId = payloadWithCleanup.processing_request_id

    try {
        await deps.searchRuntimeWorkflow.markContentProcessingStageRunning({
            deps,
            requestId: processingRequestId,
            stage: 'indexing',
        })
        const indexingWaitStatus = processingRequestId
            ? await deps.storage.contentProcessing.loadIndexingWaitStatus(
                  processingRequestId,
              )
            : null

        const result = await worker.indexContent(payload, deps)

        if (result.success && entityId && processingRequestId) {
            await deps.searchRuntimeWorkflow.patchContentProcessingResult({
                deps,
                requestId: processingRequestId,
                resultPatch: {
                    indexingCheckpoint: {
                        result,
                        indexingStartedAt:
                            indexingWaitStatus?.indexing_started_at,
                    },
                },
            })
        }

        if (result.success && entityId) {
            const indexedRow = await fetchIndexingRow(deps, entityId)
            const quotedContentEntityId = indexedRow
                ? getQuotedContentEntityId(indexedRow)
                : null
            if (indexedRow && quotedContentEntityId) {
                scheduleQuotedContentSelectorsAttachment({
                    deps,
                    rootContentEntityId: entityId,
                    quotedContentEntityId,
                    contentType: indexedRow.type,
                    userId: payloadWithCleanup.user_id ?? deps.userId,
                })
            }
        }

        if (result.success && entityId) {
            await deps.pageInteractionsRuntimeWorkflow.failureInbox.clearAsyncIngestionFailure(
                {
                    entityId,
                },
            )
        }

        return await finalizeContentIndexing({
            deps,
            entityId,
            processingRequestId,
            contentType:
                typeof payload.type === 'string' ? payload.type : undefined,
            userId: payloadWithCleanup.user_id ?? deps.userId,
            result,
        })
    } catch (error) {
        if (error instanceof ContentProcessingPendingError) {
            throw error
        }

        await deps.searchRuntimeWorkflow.markContentProcessingStageFailed({
            deps,
            requestId: processingRequestId,
            stage: 'indexing',
            error,
        })

        if (entityId) {
            await deps.pageInteractionsRuntimeWorkflow.failureInbox.recordAsyncIngestionFailure(
                {
                    entityId,
                    failureCode: 'index-content-failed',
                    failureMessage: await getErrorMessage(error),
                },
            )

            reportAsyncEnrichmentIssue({
                backendSentry: deps.services.backendSentry,
                error,
                contentType:
                    typeof payload.type === 'string' ? payload.type : 'unknown',
                stage: 'index-content',
                entityId,
                userId: payloadWithCleanup.user_id ?? deps.userId,
            })
        }

        throw error
    }
}
