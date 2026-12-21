import { SaveInsufficientCreditsError } from '@app/common/features/entitlements/save-insufficient-credits-error'
import type { FunctionHandlerDeps } from '../../../functions/types'
import {
    failCurrentContentProcessingStage,
    markContentProcessingStageCompleted,
    markContentProcessingStageRunning,
    markContentProcessingStageSkipped,
} from '../../content-processing/logic/processing-requests'
import {
    MEDIA_TRANSCRIPTION_SOURCE,
    getMediaTranscriptionPayloadMetadata,
    sortMediaTranscriptionRows,
    type MediaTranscriptionPayloadMetadata,
} from '../../page-interactions/types'
import type {
    MediaTranscriptionProcessingRequest,
    MediaTranscriptionStorageInterface,
} from '../storage'

const SUPPORTED_MEDIA_TRANSCRIPTION_SOURCES = [MEDIA_TRANSCRIPTION_SOURCE]
// Attempts inside one run. Failed requests are final afterwards; sweeps never
// claim them again.
const MAX_TRANSCRIPTION_ATTEMPTS = 3
const TRANSCRIPTION_RETRY_BASE_DELAY_MS = 2_000
// Limit on reclaiming stale running requests. An explicit retry of a failed
// request can start another run after this limit.
const MAX_MEDIA_TRANSCRIPTION_RUNS = 3

function delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms))
}

export type MediaTranscriptionDrainInput = {
    requestIds: string[]
    contentEntityId?: string
    mediaIndex?: number
    retryFailed?: boolean
    claimBatchSize: number
    candidateScanBatchSize: number
    concurrency: number
    staleAfterMinutes: number
}

export type MediaTranscriptionDrainResult = {
    claimed: number
    completed: number
    failed: number
    skipped: number
    skippedRequestIds: string[]
    deferredRequestIds: string[]
}

type MediaTranscriptionRequest = {
    id: string
    mediaIndex: number
    reason: 'insert' | 'update'
    skipBilling?: boolean
    source: { type: 'url'; urls: string[] }
}

function getRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null
}

function assertMediaTranscriptionRowCanRun(
    row: MediaTranscriptionProcessingRequest,
): asserts row is MediaTranscriptionProcessingRequest & {
    content_entity_id: string
    content_type: string
} {
    if (!SUPPORTED_MEDIA_TRANSCRIPTION_SOURCES.includes(row.source)) {
        throw new Error(`Unsupported processing request source ${row.source}`)
    }
    if (!row.content_entity_id) {
        throw new Error(
            'Media transcription request is missing content entity id',
        )
    }
    if (!row.content_type) {
        throw new Error('Media transcription request is missing content type')
    }
}

export class MediaTranscriptionLogic {
    constructor(
        private readonly deps: {
            storage: MediaTranscriptionStorageInterface
            createFunctionDeps(userId: string | null): FunctionHandlerDeps
            getCurrentTimeMs?: () => number
        },
    ) {}

    private getCurrentTimeMs(): number {
        return this.deps.getCurrentTimeMs?.() ?? Date.now()
    }

    private rowMatchesInput(
        row: MediaTranscriptionProcessingRequest,
        input: MediaTranscriptionDrainInput,
    ): boolean {
        if (input.mediaIndex == null) {
            return true
        }
        const metadata = getMediaTranscriptionPayloadMetadata(
            row.original_payload,
        )
        return (
            metadata?.kind === 'mediaTranscription' &&
            metadata.mediaIndex === input.mediaIndex
        )
    }

    private async listCandidateRows(
        input: MediaTranscriptionDrainInput,
    ): Promise<MediaTranscriptionProcessingRequest[]> {
        if (input.requestIds.length > 0) {
            const requestedRows =
                await this.deps.storage.listProcessingRequestsByIds({
                    sources: SUPPORTED_MEDIA_TRANSCRIPTION_SOURCES,
                    requestIds: input.requestIds,
                })
            return sortMediaTranscriptionRows(
                requestedRows.filter(
                    (row) =>
                        (input.retryFailed ||
                            row.overall_status !== 'failed') &&
                        this.rowMatchesInput(row, input),
                ),
            )
        }

        const candidateLimit = input.contentEntityId
            ? input.claimBatchSize
            : input.candidateScanBatchSize
        const staleCutoff = new Date(
            this.getCurrentTimeMs() - input.staleAfterMinutes * 60 * 1000,
        ).toISOString()
        const [queuedRows, staleRows] = await Promise.all([
            this.deps.storage.listProcessingRequestsByStatus({
                sources: SUPPORTED_MEDIA_TRANSCRIPTION_SOURCES,
                overallStatus: 'queued',
                limit: candidateLimit,
                contentEntityId: input.contentEntityId,
            }),
            this.deps.storage.listProcessingRequestsByStatus({
                sources: SUPPORTED_MEDIA_TRANSCRIPTION_SOURCES,
                overallStatus: 'running',
                limit: candidateLimit,
                contentEntityId: input.contentEntityId,
                updatedBefore: staleCutoff,
            }),
        ])

        const rowsById = new Map<string, MediaTranscriptionProcessingRequest>()
        for (const row of [...queuedRows, ...staleRows]) {
            if (this.rowMatchesInput(row, input)) {
                rowsById.set(row.id, row)
            }
        }

        return sortMediaTranscriptionRows([...rowsById.values()]).slice(
            0,
            candidateLimit,
        )
    }

    private async claimQueuedRow(params: {
        functionDeps: FunctionHandlerDeps
        row: MediaTranscriptionProcessingRequest
        retryFailed?: boolean
    }) {
        assertMediaTranscriptionRowCanRun(params.row)
        return params.functionDeps.pageInteractionsRuntimeWorkflow.mediaTranscriptionQueue.claimNextQueuedMediaTranscriptionRequest(
            {
                userId: params.functionDeps.userId,
                contentEntityId: params.row.content_entity_id,
                contentType: params.row.content_type,
                ...(params.retryFailed
                    ? { claimableOverallStatuses: ['queued', 'failed'] }
                    : {}),
            },
        )
    }

    private async reclaimStaleRow(params: {
        functionDeps: FunctionHandlerDeps
        row: MediaTranscriptionProcessingRequest
    }) {
        assertMediaTranscriptionRowCanRun(params.row)
        return params.functionDeps.pageInteractionsRuntimeWorkflow.mediaTranscriptionQueue.claimNextQueuedMediaTranscriptionRequest(
            {
                userId: params.functionDeps.userId,
                contentEntityId: params.row.content_entity_id,
                contentType: params.row.content_type,
                claimableOverallStatuses: ['queued', 'running'],
                staleRunningRequest: {
                    id: params.row.id,
                    updatedAt: params.row.updated_at,
                    fetchAttempts: params.row.fetch_attempts,
                },
            },
        )
    }

    private isStaleRunningRow(
        row: MediaTranscriptionProcessingRequest,
        input: MediaTranscriptionDrainInput,
    ): boolean {
        if (row.overall_status !== 'running') {
            return false
        }

        const updatedAtMs = Date.parse(row.updated_at ?? '')
        if (!Number.isFinite(updatedAtMs)) {
            return true
        }

        return (
            updatedAtMs <
            this.getCurrentTimeMs() - input.staleAfterMinutes * 60 * 1000
        )
    }

    private async completeIndexing(params: {
        functionDeps: FunctionHandlerDeps
        row: MediaTranscriptionProcessingRequest & {
            content_entity_id: string
            content_type: string
        }
        requestId: string
    }): Promise<void> {
        const startedAt = this.getCurrentTimeMs()
        if (!params.functionDeps.invokeRegisteredFunction) {
            throw new Error(
                'Media transcription requires direct function invocation',
            )
        }
        const indexResult = await params.functionDeps.invokeRegisteredFunction(
            'index-content',
            {
                entity_id: params.row.content_entity_id,
                type: params.row.content_type,
                force: true,
                user_id: params.functionDeps.userId ?? undefined,
                processing_request_id: params.requestId,
            },
            { userId: params.functionDeps.userId },
        )
        const indexResultRecord = getRecord(indexResult)
        if (indexResultRecord?.success === false) {
            throw new Error(
                typeof indexResultRecord.message === 'string'
                    ? indexResultRecord.message
                    : 'index-content invocation returned success=false',
            )
        }
        await markContentProcessingStageSkipped({
            deps: params.functionDeps,
            requestId: params.requestId,
            stage: 'auto_tagging',
            completeOverall: true,
        })
        params.functionDeps.services.logger.info(
            '[media-transcription-processing]',
            {
                requestId: params.requestId,
                entityId: params.row.content_entity_id,
                phase: 'indexing',
                durationMs: this.getCurrentTimeMs() - startedAt,
            },
        )
    }

    private async transcribeWithAttempts(params: {
        functionDeps: FunctionHandlerDeps
        row: MediaTranscriptionProcessingRequest & {
            content_entity_id: string
            content_type: string
        }
        request: MediaTranscriptionRequest
    }): ReturnType<
        FunctionHandlerDeps['pageInteractionsRuntimeWorkflow']['transcribeAndPersistContentMedia']
    > {
        for (let attempt = 1; ; attempt += 1) {
            try {
                return await params.functionDeps.pageInteractionsRuntimeWorkflow.transcribeAndPersistContentMedia(
                    {
                        deps: params.functionDeps,
                        contentEntityId: params.row.content_entity_id,
                        contentType: params.row.content_type,
                        mediaIndex: params.request.mediaIndex,
                        urls: params.request.source.urls,
                        skipBilling: params.request.skipBilling,
                        processingRequestId: params.request.id,
                    },
                )
            } catch (error) {
                if (
                    error instanceof SaveInsufficientCreditsError ||
                    attempt >= MAX_TRANSCRIPTION_ATTEMPTS
                ) {
                    throw error
                }
                params.functionDeps.services.logger.warn(
                    '[media-transcription-processing] retrying',
                    {
                        requestId: params.request.id,
                        attempt,
                        maxAttempts: MAX_TRANSCRIPTION_ATTEMPTS,
                        error,
                    },
                )
                await delay(TRANSCRIPTION_RETRY_BASE_DELAY_MS * attempt)
            }
        }
    }

    private async processUrlMediaSource(params: {
        functionDeps: FunctionHandlerDeps
        row: MediaTranscriptionProcessingRequest & {
            content_entity_id: string
            content_type: string
        }
        request: MediaTranscriptionRequest & {
            source: { type: 'url'; urls: string[] }
        }
    }): Promise<void> {
        await markContentProcessingStageRunning({
            deps: params.functionDeps,
            requestId: params.request.id,
            stage: 'enrichment',
        })
        const result = await this.transcribeWithAttempts(params)
        if (result.status === 'superseded') {
            await markContentProcessingStageSkipped({
                deps: params.functionDeps,
                requestId: params.request.id,
                stage: 'enrichment',
                resultPatch: {
                    mediaTranscription: { ...params.request, result },
                },
            })
            await markContentProcessingStageSkipped({
                deps: params.functionDeps,
                requestId: params.request.id,
                stage: 'indexing',
            })
            await markContentProcessingStageSkipped({
                deps: params.functionDeps,
                requestId: params.request.id,
                stage: 'auto_tagging',
                completeOverall: true,
            })
            return
        }
        await markContentProcessingStageCompleted({
            deps: params.functionDeps,
            requestId: params.request.id,
            stage: 'enrichment',
            resultPatch: {
                mediaTranscription: {
                    ...params.request,
                    result,
                },
            },
        })
        if (params.row.parent_request_id) {
            await markContentProcessingStageSkipped({
                deps: params.functionDeps,
                requestId: params.request.id,
                stage: 'indexing',
            })
            await markContentProcessingStageSkipped({
                deps: params.functionDeps,
                requestId: params.request.id,
                stage: 'auto_tagging',
                completeOverall: true,
            })
        } else {
            await this.completeIndexing({
                functionDeps: params.functionDeps,
                row: params.row,
                requestId: params.request.id,
            })
        }
    }

    private async processRow(params: {
        input: MediaTranscriptionDrainInput
        row: MediaTranscriptionProcessingRequest
    }): Promise<
        | { status: 'completed' | 'failed'; requestId: string }
        | { status: 'skipped'; reason: string; requestId: string }
    > {
        assertMediaTranscriptionRowCanRun(params.row)
        const functionDeps = this.deps.createFunctionDeps(
            params.row.user_id ?? null,
        )
        const initialMetadata = getMediaTranscriptionPayloadMetadata(
            params.row.original_payload,
        )
        if (!initialMetadata) {
            await failCurrentContentProcessingStage({
                deps: functionDeps,
                requestId: params.row.id,
                error: new Error(
                    'Media transcription request payload is invalid',
                ),
            })
            return { status: 'failed', requestId: params.row.id }
        }
        let claimed:
            | {
                  id: string
                  metadata: MediaTranscriptionPayloadMetadata
              }
            | undefined = {
            id: params.row.id,
            metadata: initialMetadata,
        }

        if (
            params.row.overall_status === 'queued' ||
            (params.input.retryFailed && params.row.overall_status === 'failed')
        ) {
            claimed =
                (await this.claimQueuedRow({
                    functionDeps,
                    row: params.row,
                    retryFailed: params.input.retryFailed,
                })) ?? undefined
            if (!claimed) {
                return {
                    status: 'skipped',
                    reason: 'not-claimed',
                    requestId: params.row.id,
                }
            }
        } else if (this.isStaleRunningRow(params.row, params.input)) {
            if (params.row.fetch_attempts >= MAX_MEDIA_TRANSCRIPTION_RUNS) {
                await failCurrentContentProcessingStage({
                    deps: functionDeps,
                    requestId: params.row.id,
                    error: new Error(
                        `Media transcription stopped without finishing in ${params.row.fetch_attempts} runs`,
                    ),
                })
                return { status: 'failed', requestId: params.row.id }
            }
            claimed =
                (await this.reclaimStaleRow({
                    functionDeps,
                    row: params.row,
                })) ?? undefined
            if (!claimed) {
                return {
                    status: 'skipped',
                    reason: 'not-reclaimed',
                    requestId: params.row.id,
                }
            }
        } else if (params.row.overall_status !== 'running') {
            return {
                status: 'skipped',
                reason: `unsupported-status:${params.row.overall_status}`,
                requestId: params.row.id,
            }
        } else {
            return {
                status: 'skipped',
                reason: 'running-not-stale',
                requestId: params.row.id,
            }
        }

        try {
            await this.processUrlMediaSource({
                functionDeps,
                row: params.row,
                request: {
                    id: claimed.id,
                    ...claimed.metadata,
                    source: claimed.metadata.source,
                },
            })
        } catch (error) {
            await failCurrentContentProcessingStage({
                deps: functionDeps,
                requestId: claimed.id,
                error,
            })
            if (!(error instanceof SaveInsufficientCreditsError)) {
                functionDeps.services.backendSentry.captureException(error, {
                    context: 'media-transcription-request-failed',
                    extras: {
                        requestId: claimed.id,
                        contentEntityId: params.row.content_entity_id,
                        contentType: params.row.content_type,
                        mediaIndex: claimed.metadata.mediaIndex,
                    },
                })
            }
            throw error
        }

        return { status: 'completed', requestId: claimed.id }
    }

    async drain(
        input: MediaTranscriptionDrainInput,
    ): Promise<MediaTranscriptionDrainResult> {
        const candidates = await this.listCandidateRows(input)
        const pendingRows = [...candidates]
        const activeRows = new Map<string, Promise<void>>()
        let claimed = 0
        let completed = 0
        let failed = 0
        let skipped = 0
        const skippedRequestIds: string[] = []
        const deferredRequestIds: string[] = []

        const startNextRows = () => {
            while (
                activeRows.size < input.concurrency &&
                pendingRows.length > 0 &&
                claimed + activeRows.size < input.claimBatchSize
            ) {
                const row = pendingRows.shift()
                if (!row?.id || activeRows.has(row.id)) {
                    continue
                }

                const promise = (async () => {
                    const result = await this.processRow({ input, row })
                    if (result.status === 'completed') {
                        claimed += 1
                        completed += 1
                    } else if (result.status === 'failed') {
                        claimed += 1
                        failed += 1
                    } else {
                        skipped += 1
                        skippedRequestIds.push(row.id)
                    }
                })()
                    .catch((error) => {
                        failed += 1
                        throw error
                    })
                    .finally(() => {
                        activeRows.delete(row.id)
                    })

                activeRows.set(row.id, promise)
            }
        }

        while (
            (pendingRows.length > 0 && claimed < input.claimBatchSize) ||
            activeRows.size > 0
        ) {
            startNextRows()
            if (activeRows.size > 0) {
                await Promise.race(activeRows.values())
            } else {
                break
            }
        }

        return {
            claimed,
            completed,
            failed,
            skipped,
            skippedRequestIds,
            deferredRequestIds,
        }
    }
}
