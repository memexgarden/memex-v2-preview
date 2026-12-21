import { generateUUID } from '@app/common/utils/generate-uuid'
import type { MediaTranscription } from '@app/common/features/media-transcription/types'
import { getTranscriptionUsageMicrosForDurationSeconds } from '@app/common/features/transcription/billing'
import type { FunctionHandlerDeps } from '../../../functions/types'
import type { TranscribeMediaInput, TranscriptionsWorkflow } from '../types'

// Longest stated duration accepted for one request. Larger finite values would
// overflow the charge and the provider's millisecond limit.
const MAX_TRANSCRIBE_MEDIA_DURATION_SECONDS = 24 * 60 * 60

export class TranscriptionsLogic implements TranscriptionsWorkflow {
    constructor(
        private readonly deps: {
            storage: FunctionHandlerDeps['storage']
            services: Pick<
                FunctionHandlerDeps['services'],
                'assemblyAI' | 'logger'
            >
            getServerTimestamp: FunctionHandlerDeps['getServerTimestamp']
            contentBillingWorkflow: Pick<
                FunctionHandlerDeps['contentBillingWorkflow'],
                'chargeUsageBalance'
            >
        },
    ) {}

    async transcribeMedia(
        payload: TranscribeMediaInput,
        userId: string | null,
    ): Promise<MediaTranscription> {
        const { audioUrl, audioBase64, metadata, identifiers } = payload
        if (!audioUrl && !audioBase64)
            throw new Error('audioUrl or audioBase64 is required')
        if (!userId) throw new Error('User must be authenticated')
        const maxDurationSeconds = metadata?.duration
        if (
            typeof maxDurationSeconds !== 'number' ||
            !Number.isFinite(maxDurationSeconds) ||
            maxDurationSeconds <= 0
        )
            throw new Error('metadata.duration is required')
        if (maxDurationSeconds > MAX_TRANSCRIBE_MEDIA_DURATION_SECONDS)
            throw new Error(
                `metadata.duration must be at most ${MAX_TRANSCRIBE_MEDIA_DURATION_SECONDS} seconds`,
            )
        const usageMicros = getTranscriptionUsageMicrosForDurationSeconds(
            maxDurationSeconds,
            { transcriptionQuality: 'standard' },
        )
        // chargeUsageBalance treats an unusable amount as free, so the debit
        // has to be a real positive amount before it gets there.
        if (!Number.isSafeInteger(usageMicros) || usageMicros <= 0)
            throw new Error('Transcription charge could not be calculated')
        if (audioUrl) {
            try {
                void new URL(audioUrl)
            } catch {
                throw new Error('Invalid audioUrl format')
            }
        }
        // The stated duration is paid in full before the provider is called,
        // and the provider stops transcribing there. Concurrent requests can't
        // spend past the balance and no transcript is left partly unpaid.
        // Outside the try below: its catch would strip the credits error code.
        await this.deps.contentBillingWorkflow.chargeUsageBalance({
            userId,
            usageMicros,
            action: 'transcribe-media',
        })
        try {
            const limit = { maxDurationSeconds }
            let result
            if (audioUrl)
                result =
                    await this.deps.services.assemblyAI.transcribeAudioFile(
                        audioUrl,
                        limit,
                    )
            else if (audioBase64)
                result =
                    await this.deps.services.assemblyAI.transcribeAudioBuffer(
                        Buffer.from(audioBase64, 'base64'),
                        limit,
                    )
            if (!result)
                throw new Error('Transcription failed: No result returned')
            const now = this.deps.getServerTimestamp()
            const transcription = {
                id: generateUUID(),
                created_at: now,
                updated_at: now,
                transcript: result.transcript,
                transcriptText: result.transcriptText,
                metadata: metadata!,
                identifiers: identifiers || [],
            }
            await this.deps.storage.mediaTranscriptions.saveTranscription(
                transcription,
            )
            return transcription
        } catch (error) {
            this.deps.services.logger.error('Video transcription failed', {
                error,
            })
            throw new Error(
                `Transcription failed: ${error instanceof Error ? error.message : 'Unknown error'}`,
            )
        }
    }
}
