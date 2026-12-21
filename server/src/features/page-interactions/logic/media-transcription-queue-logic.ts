import type { FunctionHandlerDeps } from '../../../functions/types'
import {
    MEDIA_TRANSCRIPTION_SOURCE,
    getMediaTranscriptionDedupeKey,
    getMediaTranscriptionPayloadMetadata,
    sortMediaTranscriptionRows,
    type ClaimedMediaTranscriptionRequest,
    type MediaTranscriptionInput,
    type MediaTranscriptionPayload,
    type MediaTranscriptionPayloadMetadata,
    type MediaTranscriptionReason,
    type MediaTranscriptionRequestRow,
} from '../utils/media-transcription-processing-queue'
import type {
    MediaTranscriptionQueueCreateRequest,
    MediaTranscriptionQueueCompleteStage,
} from '../types'

type MediaTranscriptionQueueDeps = {
    storage: Pick<FunctionHandlerDeps['storage'], 'pageInteractions'>
    createRequest: MediaTranscriptionQueueCreateRequest
    completeStage: MediaTranscriptionQueueCompleteStage
}

export class MediaTranscriptionQueueLogic {
    constructor(private readonly deps: MediaTranscriptionQueueDeps) {}

    async ensureMediaTranscriptionProcessingRequests(params: {
        userId: string | null
        parentRequestId?: string
        contentEntityId: string
        contentType: string
        media: MediaTranscriptionInput[]
        reason: MediaTranscriptionReason
        skipBilling?: boolean
    }): Promise<{ requestIds: string[]; createdRequestIds: string[] }> {
        const media = params.media.filter((input) =>
            Boolean(getMediaTranscriptionPayloadMetadata(input)),
        )
        if (media.length === 0) {
            return { requestIds: [], createdRequestIds: [] }
        }

        const existingRows =
            await this.deps.storage.pageInteractions.listMediaTranscriptionRequests(
                {
                    source: MEDIA_TRANSCRIPTION_SOURCE,
                    contentEntityId: params.contentEntityId,
                    userId: params.userId ?? undefined,
                },
            )

        const existingByTarget = new Map<string, string>()
        // A re-save can carry new signed URLs for the same media, so an open job
        // for the media index is reused even when its URLs differ.
        const openByMediaIndex = new Map<number, string>()
        for (const row of existingRows) {
            if (row.overall_status === 'failed') {
                continue
            }
            const metadata = getMediaTranscriptionPayloadMetadata(
                row.original_payload,
            )
            if (metadata) {
                existingByTarget.set(
                    getMediaTranscriptionDedupeKey(metadata),
                    row.id,
                )
                if (
                    row.overall_status === 'queued' ||
                    row.overall_status === 'running'
                ) {
                    openByMediaIndex.set(metadata.mediaIndex, row.id)
                }
            }
        }

        const requestIds: string[] = []
        const createdRequestIds: string[] = []
        for (const input of media) {
            const existingRequestId =
                existingByTarget.get(getMediaTranscriptionDedupeKey(input)) ??
                openByMediaIndex.get(input.mediaIndex)
            if (existingRequestId) {
                requestIds.push(existingRequestId)
                continue
            }

            const payload: MediaTranscriptionPayload = {
                entity_id: params.contentEntityId,
                type: params.contentType,
                reason: params.reason,
                ...input,
                ...(params.skipBilling ? { skipBilling: true } : {}),
            }
            const request = await this.deps.createRequest({
                userId: params.userId,
                payload,
                source: MEDIA_TRANSCRIPTION_SOURCE,
                parentRequestId: params.parentRequestId,
                contentEntityId: params.contentEntityId,
                contentType: params.contentType,
                status: 'queued',
                resultPayload: {
                    mediaTranscription: {
                        mediaIndex: input.mediaIndex,
                        source: input.source,
                    },
                },
            })

            requestIds.push(request.id)
            createdRequestIds.push(request.id)
        }

        return { requestIds, createdRequestIds }
    }

    async claimNextQueuedMediaTranscriptionRequest(params: {
        userId: string | null
        contentEntityId: string
        contentType: string
        claimableOverallStatuses?: string[]
        staleRunningRequest?: {
            id: string
            updatedAt: string
            fetchAttempts: number
        }
    }): Promise<ClaimedMediaTranscriptionRequest | null> {
        // Failed is final: only an explicit retry passes 'failed' here.
        const claimableOverallStatuses = new Set(
            params.claimableOverallStatuses?.length
                ? params.claimableOverallStatuses
                : ['queued'],
        )
        const data =
            await this.deps.storage.pageInteractions.listMediaTranscriptionRequests(
                {
                    source: MEDIA_TRANSCRIPTION_SOURCE,
                    contentEntityId: params.contentEntityId,
                    userId: params.userId ?? undefined,
                },
            )

        const rows = sortMediaTranscriptionRows(
            (data as MediaTranscriptionRequestRow[]).filter((row) =>
                Boolean(
                    getMediaTranscriptionPayloadMetadata(row.original_payload),
                ),
            ),
        )

        let nextClaimable:
            | (MediaTranscriptionRequestRow & {
                  metadata: MediaTranscriptionPayloadMetadata
              })
            | null = null

        for (const row of rows) {
            if (
                row.overall_status === 'completed' ||
                row.enrichment_status === 'completed' ||
                row.enrichment_status === 'skipped' ||
                (row.overall_status === 'failed' &&
                    !claimableOverallStatuses.has('failed'))
            ) {
                continue
            }
            if (claimableOverallStatuses.has(row.overall_status)) {
                const metadata = getMediaTranscriptionPayloadMetadata(
                    row.original_payload,
                )
                if (!metadata) {
                    continue
                }
                nextClaimable = { ...row, metadata }
                break
            }

            return null
        }

        if (!nextClaimable) {
            return null
        }

        const staleRunningRequest =
            nextClaimable.overall_status === 'running'
                ? params.staleRunningRequest
                : undefined
        if (
            nextClaimable.overall_status === 'running' &&
            nextClaimable.id !== staleRunningRequest?.id
        ) {
            return null
        }

        const fetchAttempts =
            staleRunningRequest?.fetchAttempts ??
            (Number(nextClaimable.fetch_attempts) || 0)
        if (
            !(await this.deps.storage.pageInteractions.claimMediaTranscriptionRequest(
                {
                    requestId: nextClaimable.id,
                    overallStatus: nextClaimable.overall_status,
                    fetchAttempts,
                    expectedUpdatedAt: staleRunningRequest?.updatedAt,
                    patch: {
                        current_stage: 'fetch',
                        overall_status: 'running',
                        fetch_status: 'running',
                        fetch_attempts: fetchAttempts + 1,
                        fetch_error: null,
                        fetch_started_at: new Date().toISOString(),
                        fetch_finished_at: null,
                        enrichment_status: 'pending',
                        enrichment_error: null,
                        enrichment_started_at: null,
                        enrichment_finished_at: null,
                        indexing_status: 'pending',
                        indexing_error: null,
                        indexing_started_at: null,
                        indexing_finished_at: null,
                        auto_tagging_status: 'pending',
                        auto_tagging_error: null,
                        auto_tagging_started_at: null,
                        auto_tagging_finished_at: null,
                        last_error_stage: null,
                        last_error_message: null,
                    },
                },
            ))
        ) {
            return null
        }

        await this.deps.completeStage({
            requestId: nextClaimable.id,
            stage: 'fetch',
            contentEntityId: params.contentEntityId,
            contentType: params.contentType,
            resultPatch: {
                mediaTranscription: nextClaimable.metadata,
            },
        })

        return {
            id: nextClaimable.id,
            metadata: nextClaimable.metadata,
        }
    }
}
