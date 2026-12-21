import type { ContentBillingWorkflow } from '../../entitlements/types'
import type { BackendServicesModules } from '../../../services/types'
import type { BackendStorageModules } from '../../../storage/types'
import type { BackendDatabaseClient } from '../../../types/database'
import { SaveInsufficientCreditsError } from '@app/common/features/entitlements/save-insufficient-credits-error'
import type { TranscriptionQuality } from '@app/common/features/transcription/types'
import type { MediaTranscriptionResponse } from '../../media-transcription/types'
import type { FunctionHandlerDeps } from '../../../functions/types'

type TranscriptionDeps = {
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

type TranscriptionBilling = {
    userId: string
    action: string
    details?: Record<string, unknown>
}

type EmptyResult<T> = T | null | undefined

function isTwitterBotTranscriptionTiming(
    billing?: TranscriptionBilling | null,
): boolean {
    return billing?.action === 'twitter_initial_transcription'
}

function getTwitterBotTranscriptionTimingDetails(
    billing?: TranscriptionBilling | null,
): {
    contentEntityId: string | null
    targetTweetId: string | null
} {
    const contentEntityId =
        typeof billing?.details?.contentEntityId === 'string'
            ? billing.details.contentEntityId
            : null
    const targetTweetId =
        typeof billing?.details?.tweetId === 'string'
            ? billing.details.tweetId
            : null

    return {
        contentEntityId,
        targetTweetId,
    }
}

function logTwitterEnrichmentTranscription(
    logger: BackendServicesModules['logger'],
    enabled: boolean,
    message: string,
    params: {
        billing?: TranscriptionBilling | null
        candidateUrls?: string[]
        url?: string
        elapsedMs?: number
        status:
            | 'selected'
            | 'started'
            | 'success'
            | 'empty'
            | 'error'
            | 'no-candidates'
        error?: unknown
        segmentCount?: number
        hasText?: boolean
        language?: string | null
    },
): void {
    if (!enabled) {
        return
    }

    const { contentEntityId, targetTweetId } =
        getTwitterBotTranscriptionTimingDetails(params.billing)
    logger.warn('[twitter-enrichment-transcription]', {
        message,
        status: params.status,
        contentEntityId,
        targetTweetId,
        candidateCount: params.candidateUrls?.length ?? undefined,
        url: params.url,
        elapsedMs: params.elapsedMs,
        segmentCount: params.segmentCount,
        hasText: params.hasText,
        language: params.language,
        error:
            params.error instanceof Error
                ? params.error.message
                : params.error
                  ? String(params.error)
                  : undefined,
    })
}

function logTwitterBotTranscriptionTiming(
    logger: BackendServicesModules['logger'],
    enabled: boolean,
    message: string,
    params: {
        billing?: TranscriptionBilling | null
        url?: string
        elapsedMs?: number
        status: 'started' | 'success' | 'empty' | 'error'
        error?: unknown
        segmentCount?: number
        hasText?: boolean
        language?: string | null
    },
): void {
    if (!enabled || !isTwitterBotTranscriptionTiming(params.billing)) {
        return
    }

    const { contentEntityId, targetTweetId } =
        getTwitterBotTranscriptionTimingDetails(params.billing)
    logger.warn('[twitter-bot-transcription-timing]', {
        message,
        status: params.status,
        contentEntityId,
        targetTweetId,
        url: params.url,
        elapsedMs: params.elapsedMs,
        segmentCount: params.segmentCount,
        hasText: params.hasText,
        language: params.language,
        error:
            params.error instanceof Error
                ? params.error.message
                : params.error
                  ? String(params.error)
                  : undefined,
    })
}

function logTranscriptionTrace(
    logger: BackendServicesModules['logger'],
    enabled: boolean,
    message: string,
    details: Record<string, unknown>,
): void {
    if (!enabled) {
        return
    }

    logger.warn('[transcription-trace]', { ...details, message })
}

export type TranscriptionCandidateSuccess<T> = {
    status: 'success'
    usedUrl: string
    transcription: MediaTranscriptionResponse
    mappedResult: T
}

export type TranscriptionCandidateEmpty = {
    status: 'empty'
    usedUrl: string
    transcription: MediaTranscriptionResponse
}

export async function transcribeMediaUrlCandidatesWithBilling<T>(params: {
    deps: TranscriptionDeps
    transcriptionWorkflow: Pick<
        FunctionHandlerDeps['mediaEnrichmentWorkflow'],
        'transcribeMediaUrlWithBilling' | 'prepareTranscriptionCharge'
    >
    urls: Array<string | undefined | null>
    redactMediaUrlFromTrace?: boolean
    billing?: TranscriptionBilling | null
    speakerId?: boolean
    transcriptionQuality?: TranscriptionQuality
    mediaDurationMs?: number | null
    transcriptionProgress?: {
        processingRequestId: string
        mediaKey: string
    }
    mapResult: (transcription: MediaTranscriptionResponse) => EmptyResult<T>
}): Promise<
    TranscriptionCandidateSuccess<T> | TranscriptionCandidateEmpty | null
> {
    const timingEnabled = params.deps.mediaTranscriptionTimingLogs
    const candidateUrls = [
        ...new Set(
            params.urls
                .map((url) => url?.trim())
                .filter((url): url is string => !!url),
        ),
    ]

    if (!candidateUrls.length) {
        logTwitterEnrichmentTranscription(
            params.deps.services.logger,
            timingEnabled,
            'No transcription candidate URLs were available',
            {
                billing: params.billing,
                status: 'no-candidates',
            },
        )
        return null
    }

    logTwitterEnrichmentTranscription(
        params.deps.services.logger,
        timingEnabled,
        'Selected transcription candidates',
        {
            billing: params.billing,
            candidateUrls,
            status: 'selected',
        },
    )
    logTranscriptionTrace(
        params.deps.services.logger,
        timingEnabled,
        'candidate selection',
        {
            candidateCount: candidateUrls.length,
            candidates: params.redactMediaUrlFromTrace
                ? undefined
                : candidateUrls,
        },
    )

    let lastFailure: { error: unknown } | undefined
    let lastEmptyResult: TranscriptionCandidateEmpty | null = null

    for (const url of candidateUrls) {
        const startedAt = Date.now()
        const traceUrl = params.redactMediaUrlFromTrace ? undefined : url
        try {
            logTwitterEnrichmentTranscription(
                params.deps.services.logger,
                timingEnabled,
                'Starting Cloudflare transcription candidate',
                {
                    billing: params.billing,
                    candidateUrls,
                    url: traceUrl,
                    status: 'started',
                },
            )
            logTwitterBotTranscriptionTiming(
                params.deps.services.logger,
                timingEnabled,
                'Started Cloudflare transcription candidate',
                {
                    billing: params.billing,
                    url: traceUrl,
                    status: 'started',
                },
            )
            logTranscriptionTrace(
                params.deps.services.logger,
                timingEnabled,
                'candidate start',
                {
                    url: traceUrl,
                },
            )
            const transcription =
                await params.transcriptionWorkflow.transcribeMediaUrlWithBilling(
                    {
                        deps: {
                            services: params.deps.services,
                            contentBillingWorkflow:
                                params.deps.contentBillingWorkflow,
                            storage: params.deps.storage,
                            db: params.deps.db,
                            mediaTranscriptionTimingLogs:
                                params.deps.mediaTranscriptionTimingLogs,
                            mediaEnrichmentWorkflow:
                                params.transcriptionWorkflow,
                        },
                        url,
                        redactMediaUrlFromTrace: params.redactMediaUrlFromTrace,
                        billing: params.billing,
                        speakerId: params.speakerId,
                        transcriptionQuality: params.transcriptionQuality,
                        mediaDurationMs: params.mediaDurationMs,
                        transcriptionProgress: params.transcriptionProgress,
                    },
                )
            const mappedResult = params.mapResult(transcription)
            if (mappedResult != null) {
                const elapsedMs = Date.now() - startedAt
                logTwitterEnrichmentTranscription(
                    params.deps.services.logger,
                    timingEnabled,
                    'Cloudflare transcription candidate succeeded',
                    {
                        billing: params.billing,
                        candidateUrls,
                        url: traceUrl,
                        status: 'success',
                        elapsedMs,
                        segmentCount: transcription.segments?.length ?? 0,
                        hasText: Boolean(transcription.text?.trim()),
                        language:
                            transcription.transcription_info?.language ?? null,
                    },
                )
                logTwitterBotTranscriptionTiming(
                    params.deps.services.logger,
                    timingEnabled,
                    'Completed Cloudflare transcription candidate',
                    {
                        billing: params.billing,
                        url: traceUrl,
                        status: 'success',
                        elapsedMs,
                        segmentCount: transcription.segments?.length ?? 0,
                        hasText: Boolean(transcription.text?.trim()),
                        language:
                            transcription.transcription_info?.language ?? null,
                    },
                )
                logTranscriptionTrace(
                    params.deps.services.logger,
                    timingEnabled,
                    'candidate success',
                    {
                        url: traceUrl,
                        elapsedMs,
                        segmentCount: transcription.segments?.length ?? 0,
                        hasText: Boolean(transcription.text?.trim()),
                        language:
                            transcription.transcription_info?.language ?? null,
                    },
                )
                return {
                    status: 'success',
                    usedUrl: url,
                    transcription,
                    mappedResult,
                }
            }

            lastEmptyResult = {
                status: 'empty',
                usedUrl: url,
                transcription,
            }
            const elapsedMs = Date.now() - startedAt
            logTwitterEnrichmentTranscription(
                params.deps.services.logger,
                timingEnabled,
                'Cloudflare transcription candidate returned no usable transcript content',
                {
                    billing: params.billing,
                    candidateUrls,
                    url: traceUrl,
                    status: 'empty',
                    elapsedMs,
                    segmentCount: transcription.segments?.length ?? 0,
                    hasText: Boolean(transcription.text?.trim()),
                    language:
                        transcription.transcription_info?.language ?? null,
                },
            )
            logTwitterBotTranscriptionTiming(
                params.deps.services.logger,
                timingEnabled,
                'Completed Cloudflare transcription candidate',
                {
                    billing: params.billing,
                    url: traceUrl,
                    status: 'empty',
                    elapsedMs,
                    segmentCount: transcription.segments?.length ?? 0,
                    hasText: Boolean(transcription.text?.trim()),
                    language:
                        transcription.transcription_info?.language ?? null,
                },
            )
            logTranscriptionTrace(
                params.deps.services.logger,
                timingEnabled,
                'candidate empty',
                {
                    url: traceUrl,
                    elapsedMs,
                    segmentCount: transcription.segments?.length ?? 0,
                    hasText: Boolean(transcription.text?.trim()),
                    language:
                        transcription.transcription_info?.language ?? null,
                },
            )
        } catch (error) {
            // Another URL for the same media would fail the same way.
            if (error instanceof SaveInsufficientCreditsError) {
                throw error
            }
            lastFailure = { error }
            params.deps.services.backendSentry.captureException(error, {
                context: 'content-enrichment:transcription-candidate',
                extras: { userId: params.billing?.userId },
            })
            const elapsedMs = Date.now() - startedAt
            const traceError = params.redactMediaUrlFromTrace
                ? undefined
                : error
            logTwitterEnrichmentTranscription(
                params.deps.services.logger,
                timingEnabled,
                'Cloudflare transcription candidate threw an error',
                {
                    billing: params.billing,
                    candidateUrls,
                    url: traceUrl,
                    status: 'error',
                    elapsedMs,
                    error: traceError,
                },
            )
            logTwitterBotTranscriptionTiming(
                params.deps.services.logger,
                timingEnabled,
                'Completed Cloudflare transcription candidate',
                {
                    billing: params.billing,
                    url: traceUrl,
                    status: 'error',
                    elapsedMs,
                    error: traceError,
                },
            )
            logTranscriptionTrace(
                params.deps.services.logger,
                timingEnabled,
                'candidate error',
                {
                    url: traceUrl,
                    elapsedMs,
                    error: params.redactMediaUrlFromTrace
                        ? undefined
                        : error instanceof Error
                          ? error.message
                          : String(error),
                },
            )
        }
    }

    // A candidate that transcribed to nothing proves that the media is silent.
    if (lastFailure && !lastEmptyResult) {
        throw lastFailure.error
    }

    return lastEmptyResult
}
