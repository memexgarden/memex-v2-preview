import type { ContentBillingWorkflow } from '../../entitlements/types'
import type { BackendServicesModules } from '../../../services/types'
import type { BackendStorageModules } from '../../../storage/types'
import type { BackendDatabaseClient } from '../../../types/database'
import type { MediaTranscriptionResponse } from '../types'
import type {
    TranscriptionProvider,
    TranscriptionQuality,
} from '@app/common/features/transcription/types'
import { getTranscriptionProviderForQuality } from '@app/common/features/transcription/billing'
import type { FunctionHandlerDeps } from '../../../functions/types'

type MediaTranscriptionDeps = {
    mediaEnrichmentWorkflow: Pick<
        FunctionHandlerDeps['mediaEnrichmentWorkflow'],
        'prepareTranscriptionCharge'
    >
    services: Pick<
        BackendServicesModules,
        'backendSentry' | 'logger' | 'mediaTranscription' | 'xaiSpeechToText'
    >
    contentBillingWorkflow: Pick<
        ContentBillingWorkflow,
        'assertCanStartSaveStep' | 'chargeUsageBalance'
    >
    storage?: BackendStorageModules | null
    db?: BackendDatabaseClient | null
    mediaTranscriptionTimingLogs: boolean
}

type MediaTranscriptionBilling = {
    userId: string
    action: string
    details?: Record<string, unknown>
}

const SPEAKER_ID_DIRECT_XAI_MAX_DURATION_SECONDS = 45 * 60
const LONG_MEDIA_TRANSCRIPTION_REQUEST_TIMEOUT_MS = 30 * 60 * 1000

function getErrorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

function logTranscriptionBackend(
    logger: BackendServicesModules['logger'],
    enabled: boolean,
    message: string,
    details: Record<string, unknown>,
): void {
    if (!enabled) {
        return
    }

    logger.warn('[transcription-backend]', { ...details, message })
}

function shouldUseDirectXaiSpeechToText(params: {
    mediaDurationMs?: number | null
}): boolean {
    const mediaDurationSeconds = getMediaDurationSeconds(params.mediaDurationMs)
    return (
        typeof mediaDurationSeconds === 'number' &&
        mediaDurationSeconds > 0 &&
        mediaDurationSeconds < SPEAKER_ID_DIRECT_XAI_MAX_DURATION_SECONDS
    )
}

function getMediaTranscriptionRequestTimeoutMs(params: {
    speakerId?: boolean
    mediaDurationMs?: number | null
}): number | undefined {
    const mediaDurationSeconds = getMediaDurationSeconds(params.mediaDurationMs)
    if (
        typeof mediaDurationSeconds === 'number' &&
        mediaDurationSeconds >= SPEAKER_ID_DIRECT_XAI_MAX_DURATION_SECONDS
    ) {
        return LONG_MEDIA_TRANSCRIPTION_REQUEST_TIMEOUT_MS
    }

    if (params.speakerId === true && typeof mediaDurationSeconds !== 'number') {
        return LONG_MEDIA_TRANSCRIPTION_REQUEST_TIMEOUT_MS
    }

    return undefined
}

function shouldRetryDirectXaiAfterMediaServiceError(url: string): boolean {
    return !/\.m3u8(?:$|\?)/i.test(url)
}

async function transcribeDirectXaiSpeakerId(params: {
    deps: MediaTranscriptionDeps
    url: string
}): Promise<MediaTranscriptionResponse> {
    return params.deps.services.xaiSpeechToText.transcribeMediaUrl(params.url)
}

function getMediaDurationSeconds(
    mediaDurationMs: number | null | undefined,
): number | undefined {
    return typeof mediaDurationMs === 'number' &&
        Number.isFinite(mediaDurationMs) &&
        mediaDurationMs > 0
        ? mediaDurationMs / 1000
        : undefined
}

function getTranscriptionDurationSeconds(transcription: {
    segments?: Array<{ start?: number; end?: number }>
}): number {
    const segmentEnds = (transcription.segments ?? [])
        .map((segment) =>
            typeof segment.end === 'number' && Number.isFinite(segment.end)
                ? segment.end
                : null,
        )
        .filter((value): value is number => value != null)

    if (!segmentEnds.length) {
        return 0
    }

    return Math.max(...segmentEnds)
}

export async function transcribeMediaUrlWithBilling(params: {
    deps: MediaTranscriptionDeps
    url: string
    redactMediaUrlFromTrace?: boolean
    billing?: MediaTranscriptionBilling | null
    speakerId?: boolean
    transcriptionQuality?: TranscriptionQuality
    transcriptionProvider?: TranscriptionProvider
    mediaMimeType?: string
    mediaDurationMs?: number | null
    transcriptionProgress?: {
        processingRequestId: string
        mediaKey: string
    }
}): Promise<MediaTranscriptionResponse> {
    let transcription: MediaTranscriptionResponse
    const traceUrl = params.redactMediaUrlFromTrace ? undefined : params.url
    const mediaDurationSeconds = getMediaDurationSeconds(params.mediaDurationMs)
    const transcriptionProvider =
        params.transcriptionProvider ??
        (params.transcriptionQuality
            ? getTranscriptionProviderForQuality(params.transcriptionQuality, {
                  speakerId: params.speakerId,
              })
            : undefined)
    const mediaServiceRequestTimeoutMs = getMediaTranscriptionRequestTimeoutMs({
        speakerId: params.speakerId,
        mediaDurationMs: params.mediaDurationMs,
    })

    if (params.billing?.userId && (!params.deps.storage || !params.deps.db)) {
        throw new Error('Transcription billing dependencies are unavailable')
    }
    const transcriptionCharge = params.billing?.userId
        ? await params.deps.mediaEnrichmentWorkflow.prepareTranscriptionCharge({
              transcriptionQuality:
                  params.transcriptionQuality ??
                  (transcriptionProvider === 'elevenlabs'
                      ? 'premium'
                      : params.speakerId === true
                        ? 'standard'
                        : 'cheap'),
              speakerId: params.speakerId,
              userId: params.billing.userId,
              durationSeconds: mediaDurationSeconds,
              action: params.billing.action,
              details: {
                  ...params.billing.details,
                  transcriptionUrl: params.url,
              },
          })
        : null

    if (transcriptionProvider) {
        logTranscriptionBackend(
            params.deps.services.logger,
            params.deps.mediaTranscriptionTimingLogs,
            'starting selected media transcription service',
            {
                billingAction: params.billing?.action,
                mediaDurationMs: params.mediaDurationMs,
                mediaDurationSeconds,
                transcriptionProvider,
                url: traceUrl,
            },
        )
        const startedAt = Date.now()
        transcription =
            await params.deps.services.mediaTranscription.transcribeMediaUrl(
                params.url,
                {
                    transcriptionProvider,
                    ...(transcriptionCharge?.elevenLabsApiKey
                        ? {
                              elevenLabsApiKey:
                                  transcriptionCharge.elevenLabsApiKey,
                          }
                        : {}),
                    ...(params.speakerId === true ? { speakerId: true } : {}),
                    mediaMimeType: params.mediaMimeType,
                    requestTimeoutMs: mediaServiceRequestTimeoutMs,
                    ...(params.transcriptionProgress
                        ? { progress: params.transcriptionProgress }
                        : {}),
                },
            )
        logTranscriptionBackend(
            params.deps.services.logger,
            params.deps.mediaTranscriptionTimingLogs,
            'completed selected media transcription service',
            {
                billingAction: params.billing?.action,
                elapsedMs: Date.now() - startedAt,
                mediaDurationMs: params.mediaDurationMs,
                mediaDurationSeconds,
                segmentCount: transcription.segments?.length ?? 0,
                transcriptionProvider,
            },
        )
    } else if (params.speakerId === true) {
        if (
            shouldUseDirectXaiSpeechToText({
                mediaDurationMs: params.mediaDurationMs,
            })
        ) {
            const startedAt = Date.now()
            logTranscriptionBackend(
                params.deps.services.logger,
                params.deps.mediaTranscriptionTimingLogs,
                'starting direct xAI speaker-id transcription',
                {
                    billingAction: params.billing?.action,
                    mediaDurationMs: params.mediaDurationMs,
                    mediaDurationSeconds,
                    url: traceUrl,
                },
            )
            try {
                transcription = await transcribeDirectXaiSpeakerId({
                    deps: params.deps,
                    url: params.url,
                })
                logTranscriptionBackend(
                    params.deps.services.logger,
                    params.deps.mediaTranscriptionTimingLogs,
                    'completed direct xAI speaker-id transcription',
                    {
                        billingAction: params.billing?.action,
                        elapsedMs: Date.now() - startedAt,
                        mediaDurationMs: params.mediaDurationMs,
                        mediaDurationSeconds,
                        segmentCount: transcription.segments?.length ?? 0,
                    },
                )
            } catch (error) {
                logTranscriptionBackend(
                    params.deps.services.logger,
                    params.deps.mediaTranscriptionTimingLogs,
                    'direct xAI speaker-id transcription failed; falling back to media transcription service',
                    {
                        billingAction: params.billing?.action,
                        elapsedMs: Date.now() - startedAt,
                        mediaDurationMs: params.mediaDurationMs,
                        mediaDurationSeconds,
                        error: params.redactMediaUrlFromTrace
                            ? undefined
                            : getErrorMessage(error),
                    },
                )
                params.deps.services.backendSentry.captureException(error, {
                    context: 'xai-speech-to-text-fallback',
                    extras: {
                        url: params.url,
                        billingAction: params.billing?.action,
                        userId: params.billing?.userId,
                        mediaDurationMs: params.mediaDurationMs,
                        mediaDurationSeconds,
                    },
                })
                transcription =
                    await params.deps.services.mediaTranscription.transcribeMediaUrl(
                        params.url,
                        {
                            speakerId: true,
                            mediaMimeType: params.mediaMimeType,
                            requestTimeoutMs: mediaServiceRequestTimeoutMs,
                            ...(params.transcriptionProgress
                                ? { progress: params.transcriptionProgress }
                                : {}),
                        },
                    )
            }
        } else {
            logTranscriptionBackend(
                params.deps.services.logger,
                params.deps.mediaTranscriptionTimingLogs,
                'starting media transcription service speaker-id transcription',
                {
                    billingAction: params.billing?.action,
                    mediaDurationMs: params.mediaDurationMs,
                    mediaDurationSeconds,
                    url: traceUrl,
                },
            )
            const startedAt = Date.now()
            try {
                transcription =
                    await params.deps.services.mediaTranscription.transcribeMediaUrl(
                        params.url,
                        {
                            speakerId: true,
                            mediaMimeType: params.mediaMimeType,
                            requestTimeoutMs: mediaServiceRequestTimeoutMs,
                            ...(params.transcriptionProgress
                                ? { progress: params.transcriptionProgress }
                                : {}),
                        },
                    )
                logTranscriptionBackend(
                    params.deps.services.logger,
                    params.deps.mediaTranscriptionTimingLogs,
                    'completed media transcription service speaker-id transcription',
                    {
                        billingAction: params.billing?.action,
                        elapsedMs: Date.now() - startedAt,
                        mediaDurationMs: params.mediaDurationMs,
                        mediaDurationSeconds,
                        segmentCount: transcription.segments?.length ?? 0,
                    },
                )
            } catch (error) {
                logTranscriptionBackend(
                    params.deps.services.logger,
                    params.deps.mediaTranscriptionTimingLogs,
                    'media transcription service speaker-id transcription failed',
                    {
                        billingAction: params.billing?.action,
                        elapsedMs: Date.now() - startedAt,
                        mediaDurationMs: params.mediaDurationMs,
                        mediaDurationSeconds,
                        error: params.redactMediaUrlFromTrace
                            ? undefined
                            : getErrorMessage(error),
                    },
                )
                params.deps.services.backendSentry.captureException(error, {
                    context: 'media-transcription-speaker-id-error',
                    extras: {
                        url: params.url,
                        billingAction: params.billing?.action,
                        userId: params.billing?.userId,
                        mediaDurationMs: params.mediaDurationMs,
                        mediaDurationSeconds,
                    },
                })

                if (!shouldRetryDirectXaiAfterMediaServiceError(params.url)) {
                    throw error
                }

                const fallbackStartedAt = Date.now()
                logTranscriptionBackend(
                    params.deps.services.logger,
                    params.deps.mediaTranscriptionTimingLogs,
                    'retrying direct xAI speaker-id transcription after media service failure',
                    {
                        billingAction: params.billing?.action,
                        mediaDurationMs: params.mediaDurationMs,
                        mediaDurationSeconds,
                        url: traceUrl,
                    },
                )
                try {
                    transcription = await transcribeDirectXaiSpeakerId({
                        deps: params.deps,
                        url: params.url,
                    })
                } catch (fallbackError) {
                    throw new Error(
                        `Media transcription service speaker-id failed (${getErrorMessage(error)}); direct xAI speaker-id retry failed (${getErrorMessage(fallbackError)})`,
                    )
                }
                logTranscriptionBackend(
                    params.deps.services.logger,
                    params.deps.mediaTranscriptionTimingLogs,
                    'completed direct xAI speaker-id retry after media service failure',
                    {
                        billingAction: params.billing?.action,
                        elapsedMs: Date.now() - fallbackStartedAt,
                        mediaDurationMs: params.mediaDurationMs,
                        mediaDurationSeconds,
                        segmentCount: transcription.segments?.length ?? 0,
                    },
                )
            }
        }
    } else {
        logTranscriptionBackend(
            params.deps.services.logger,
            params.deps.mediaTranscriptionTimingLogs,
            'starting media transcription service transcription',
            {
                billingAction: params.billing?.action,
                mediaDurationMs: params.mediaDurationMs,
                mediaDurationSeconds,
                url: traceUrl,
            },
        )
        const startedAt = Date.now()
        transcription =
            await params.deps.services.mediaTranscription.transcribeMediaUrl(
                params.url,
                {
                    mediaMimeType: params.mediaMimeType,
                    requestTimeoutMs: mediaServiceRequestTimeoutMs,
                    ...(params.transcriptionProgress
                        ? { progress: params.transcriptionProgress }
                        : {}),
                },
            )
        logTranscriptionBackend(
            params.deps.services.logger,
            params.deps.mediaTranscriptionTimingLogs,
            'completed media transcription service transcription',
            {
                billingAction: params.billing?.action,
                elapsedMs: Date.now() - startedAt,
                mediaDurationMs: params.mediaDurationMs,
                mediaDurationSeconds,
                segmentCount: transcription.segments?.length ?? 0,
            },
        )
    }

    const hasTranscript =
        (transcription.segments?.length ?? 0) > 0 ||
        Boolean(transcription.text?.trim())
    if (transcriptionCharge && hasTranscript) {
        try {
            await transcriptionCharge.complete({
                transcribedDurationSeconds: Math.max(
                    transcription.transcription_info?.duration ?? 0,
                    getTranscriptionDurationSeconds(transcription),
                ),
            })
        } catch (error) {
            // The transcript is kept: failing here would throw away work the
            // provider has already been paid for.
            params.deps.services.backendSentry.captureException(error, {
                context: 'transcription-charge',
                extras: {
                    billingAction: params.billing?.action,
                    userId: params.billing?.userId,
                },
            })
        }
    }

    return transcription
}
