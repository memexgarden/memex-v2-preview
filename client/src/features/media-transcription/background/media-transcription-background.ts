import { LogicWithRPC } from '@/features/web-extension-rpc/stateful-logic/logic'
import type {
    MediaTranscriptionBackgroundEvent,
    MediaTranscriptionBackgroundRemoteInterface,
    MediaTranscriptionBackgroundState,
} from './types'
import type { BackgroundModuleDeps } from '@/background-worker/common'
import {
    VideoMetadata,
    MediaTranscription,
} from '@app/common/features/media-transcription/types'
import type {
    ProcessVoiceInputRequest,
    ProcessVoiceInputResult,
} from '@app/common/features/voice-input/types'
import {
    ContentEntity,
    TranscribedMediaContentEntity,
} from '@app/common/features/page-interactions/types'
import { deductUsageBalance } from '@app/common/features/entitlements/utils/deduct-usage-balance'
import { getTranscriptionUsageMicrosForDurationSeconds } from '@app/common/features/transcription/billing'

export type Deps = BackgroundModuleDeps

export class MediaTranscriptionBackground extends LogicWithRPC<
    Deps,
    MediaTranscriptionBackgroundState,
    MediaTranscriptionBackgroundEvent,
    MediaTranscriptionBackgroundRemoteInterface
> {
    remoteInterface: MediaTranscriptionBackgroundRemoteInterface = {
        events: this.events,
        transcribeMedia: (
            audioBase64: string | null,
            metadata: VideoMetadata,
            identifiers: string[],
            audioUrl?: string,
        ) => this.transcribeMedia(audioBase64, metadata, identifiers, audioUrl),
        processVoiceInput: (input) => this.processVoiceInput(input),
        findExistingTranscription: this.findExistingTranscription,
    }

    constructor(deps: Deps) {
        super({ deps, initialState: {} })
    }

    async transcribeMedia(
        audioBase64: string | null,
        metadata: VideoMetadata,
        identifiers: string[],
        audioUrl?: string,
    ) {
        try {
            const result =
                await this.deps.services.cloudFunctions.call<MediaTranscription>(
                    'transcribe-media',
                    {
                        audioBase64,
                        audioUrl,
                        metadata,
                        identifiers,
                    },
                )

            // The transcribe-media handler charged for this result.
            await this.ensureContentEntity({
                transcription: result,
                chargeForExistingTranscript: false,
            })

            return result
        } catch (error) {
            this.deps.services.logger.error('Video transcription failed', {
                error,
            })
            throw error
        }
    }

    async processVoiceInput(
        input: ProcessVoiceInputRequest,
    ): Promise<ProcessVoiceInputResult> {
        return this.deps.services.cloudFunctions.call<ProcessVoiceInputResult>(
            'process-voice-input',
            { ...input },
        )
    }

    async findExistingTranscription(
        identifiers: string[],
    ): Promise<MediaTranscription | null> {
        const results = await this.withRpcReadSignal(async (signal) => {
            signal.throwIfAborted()
            try {
                return await this.deps.storage.mediaTranscription.findTranscriptionByIdentifiers(
                    identifiers,
                    { signal },
                )
            } catch (error) {
                signal.throwIfAborted()
                this.deps.services.errorHandling.captureError(error, {
                    context:
                        'MediaTranscriptionBackground.findExistingTranscription',
                    errorClass: 'red',
                })
                throw error
            }
        })

        this.rpcContext?.signal?.throwIfAborted()
        this.signal.throwIfAborted()

        if (results.length === 0) {
            return null
        }

        const transcription = results[0]
        await this.ensureContentEntity({
            transcription,
            chargeForExistingTranscript: true,
        })

        return transcription
    }

    private async ensureContentEntity({
        transcription,
        chargeForExistingTranscript,
    }: {
        transcription: MediaTranscription
        chargeForExistingTranscript: boolean
    }): Promise<void> {
        const userId =
            (await this.deps.services.auth.getCurrentUser())?.uid ?? ''
        if (!userId) {
            throw new Error('User not authenticated')
        }
        const existingInUserStore =
            await this.deps.storage.pageInteractions.getContentEntityByExternalId(
                transcription.id,
                userId,
            )

        if (existingInUserStore) {
            return
        }

        const duration = transcription.metadata.duration || 0
        const usageMicros =
            getTranscriptionUsageMicrosForDurationSeconds(duration)

        if (chargeForExistingTranscript && usageMicros > 0) {
            const usageResult = await deductUsageBalance(
                this.deps.storage.user,
                {
                    userId,
                    usageMicros,
                    now: Date.now(),
                    metadata: {
                        action: 'media_transcription',
                        details: {
                            transcriptionId: transcription.id,
                            duration,
                            identifiers: transcription.identifiers,
                        },
                    },
                },
            )

            if (!usageResult.success) {
                throw new Error('Insufficient Usage balance for transcription')
            }
        }

        const data: Omit<
            TranscribedMediaContentEntity,
            'created_at' | 'updated_at'
        > = {
            id: transcription.id,
            type: 'transcribedMedia',
            metadata: transcription.metadata,
            identifiers: transcription.identifiers,
            tag_ids: [],
        }
        await this.deps.services.cloudFunctions.callFunction(
            'save-content-entity',
            { data: data as ContentEntity },
        )
    }
}
