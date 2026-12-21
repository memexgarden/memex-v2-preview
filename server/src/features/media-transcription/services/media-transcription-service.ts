import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import type { TranscriptionProvider } from '@app/common/features/transcription/types'

import type { MediaTranscriptionResponse } from '../types'

export type {
    MediaTranscriptionResponse,
    MediaTranscriptionSegment,
} from '../types'

export interface MediaTranscriptionTestModeOptions {
    enabled: true
    includeDebugReport?: boolean
    mockTranscript: MediaTranscriptionResponse
}

interface MediaTranscriptionServiceConfig {
    logger: LoggerServiceInterface
    serviceUrl: string
    authToken: string
    requestTimeoutMs?: number
    maxAttempts?: number
}

const MEDIA_TRANSCRIPTION_REQUEST_TIMEOUT_MS = 10 * 60 * 1000
const MEDIA_TRANSCRIPTION_REQUEST_MAX_ATTEMPTS = 2
const MEDIA_TRANSCRIPTION_RETRYABLE_STATUSES = new Set([
    408, 425, 429, 502, 503, 504, 522, 523, 524,
])

const NO_AUDIO_STREAM_ERROR_SIGNATURES = [
    ['missing audio stream'],
    ["stream map '0:a:0' matches no streams"],
    ["failed to set value '0:a:0' for option 'map'"],
    ['matches no streams', '0:a:0'],
    ['ffmpeg audio extraction failed', 'matches no streams'],
]

type MediaTranscriptionOptions = {
    testMode?: MediaTranscriptionTestModeOptions
    transcriptionProvider?: TranscriptionProvider
    elevenLabsApiKey?: string
    speakerId?: boolean
    mediaMimeType?: string
    language?: string
    chunkDurationSeconds?: number
    chunkConcurrency?: number
    sampleSeconds?: number
    minSpeakerSeconds?: number
    minSpeakerRatio?: number
    reconciliationThreshold?: number
    requestTimeoutMs?: number
    mediaBytesPayload?: {
        mediaBase64: string
        mimeType: string
        fileName?: string
    }
    progress?: {
        processingRequestId: string
        mediaKey: string
    }
}

function isMissingAudioStreamError(responseText: string): boolean {
    const normalized = responseText.trim().toLowerCase()
    return NO_AUDIO_STREAM_ERROR_SIGNATURES.some((signature) =>
        signature.every((pattern) => normalized.includes(pattern)),
    )
}

function extractErrorDetails(responseText: string): {
    message: string
    code?: string
} {
    const trimmed = responseText.trim()
    if (!trimmed) {
        return {
            message: 'Empty response body',
        }
    }

    try {
        const parsed = JSON.parse(trimmed) as {
            error?: unknown
            code?: unknown
        }
        const code =
            typeof parsed.code === 'string' && parsed.code.trim().length > 0
                ? parsed.code.trim()
                : undefined
        if (
            typeof parsed.error === 'string' &&
            parsed.error.trim().length > 0
        ) {
            return {
                message: parsed.error.trim(),
                code,
            }
        }
        if (Array.isArray(parsed.error)) {
            const parts = parsed.error.filter(
                (item): item is string =>
                    typeof item === 'string' && item.trim().length > 0,
            )
            if (parts.length > 0) {
                return {
                    message: parts.join(' '),
                    code,
                }
            }
        }
    } catch {
        // Fall back to the raw response body when it is not JSON.
    }

    return {
        message: trimmed,
    }
}

function delay(ms: number): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, ms)
    })
}

function isRetryableFetchFailure(error: unknown): boolean {
    if (
        error instanceof Error &&
        (error.name === 'AbortError' ||
            error.message.includes('timed out') ||
            error.message.includes('network connection lost'))
    ) {
        return true
    }

    return error instanceof TypeError
}

function encodeBytesBase64(bytes: Uint8Array): string {
    const chunkSize = 0x8000
    let binary = ''
    for (let index = 0; index < bytes.length; index += chunkSize) {
        binary += String.fromCharCode(
            ...bytes.subarray(index, index + chunkSize),
        )
    }

    return btoa(binary)
}

export interface MediaTranscriptionServiceInterface {
    transcribeMediaUrl(
        url: string,
        options?: MediaTranscriptionOptions,
    ): Promise<MediaTranscriptionResponse>
    transcribeMediaBytes(
        media: {
            bytes: Uint8Array
            mimeType: string
            fileName?: string
        },
        options?: MediaTranscriptionOptions,
    ): Promise<MediaTranscriptionResponse>
}

export class MediaTranscriptionService implements MediaTranscriptionServiceInterface {
    constructor(private readonly config: MediaTranscriptionServiceConfig) {}

    async transcribeMediaUrl(
        url: string,
        options?: MediaTranscriptionOptions,
    ): Promise<MediaTranscriptionResponse> {
        if (!this.config.serviceUrl) {
            throw new Error('Missing MEDIA_TRANSCRIPTION_SERVICE_URL')
        }

        if (!this.config.authToken) {
            throw new Error('Missing MEDIA_TRANSCRIPTION_SERVICE_TOKEN')
        }

        let lastError: unknown = null
        const requestTimeoutMs =
            options?.requestTimeoutMs ??
            this.config.requestTimeoutMs ??
            MEDIA_TRANSCRIPTION_REQUEST_TIMEOUT_MS
        const maxAttempts =
            this.config.maxAttempts ?? MEDIA_TRANSCRIPTION_REQUEST_MAX_ATTEMPTS

        for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
            const controller = new AbortController()
            const timeoutHandle = setTimeout(() => {
                controller.abort()
            }, requestTimeoutMs)

            try {
                const response = await fetch(this.config.serviceUrl, {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/json',
                        authorization: `Bearer ${this.config.authToken}`,
                    },
                    signal: controller.signal,
                    body: JSON.stringify({
                        ...(options?.mediaBytesPayload
                            ? {
                                  mediaBase64:
                                      options.mediaBytesPayload.mediaBase64,
                                  mimeType: options.mediaBytesPayload.mimeType,
                                  fileName: options.mediaBytesPayload.fileName,
                              }
                            : { url }),
                        ...(options?.testMode
                            ? {
                                  testMode: options.testMode,
                              }
                            : {}),
                        ...(options?.speakerId === true
                            ? { speakerId: true }
                            : {}),
                        ...(options?.transcriptionProvider
                            ? {
                                  transcriptionProvider:
                                      options.transcriptionProvider,
                              }
                            : {}),
                        ...(options?.elevenLabsApiKey?.trim()
                            ? {
                                  elevenLabsApiKey:
                                      options.elevenLabsApiKey.trim(),
                              }
                            : {}),
                        ...(options?.mediaMimeType?.trim()
                            ? { mediaMimeType: options.mediaMimeType.trim() }
                            : {}),
                        ...(options?.language?.trim()
                            ? { language: options.language.trim() }
                            : {}),
                        ...(typeof options?.chunkDurationSeconds === 'number'
                            ? {
                                  chunkDurationSeconds:
                                      options.chunkDurationSeconds,
                              }
                            : {}),
                        ...(typeof options?.chunkConcurrency === 'number'
                            ? { chunkConcurrency: options.chunkConcurrency }
                            : {}),
                        ...(typeof options?.sampleSeconds === 'number'
                            ? { sampleSeconds: options.sampleSeconds }
                            : {}),
                        ...(typeof options?.minSpeakerSeconds === 'number'
                            ? { minSpeakerSeconds: options.minSpeakerSeconds }
                            : {}),
                        ...(typeof options?.minSpeakerRatio === 'number'
                            ? { minSpeakerRatio: options.minSpeakerRatio }
                            : {}),
                        ...(typeof options?.reconciliationThreshold === 'number'
                            ? {
                                  reconciliationThreshold:
                                      options.reconciliationThreshold,
                              }
                            : {}),
                        ...(options?.progress
                            ? { progress: options.progress }
                            : {}),
                    }),
                })

                const responseText = await response.text()

                if (!response.ok) {
                    const { message: errorMessage, code: errorCode } =
                        extractErrorDetails(responseText)
                    const rawResponseBody = responseText.trim()
                    const requestId = response.headers
                        .get('x-request-id')
                        ?.trim()
                    const upstreamRequestId = response.headers
                        .get('x-upstream-request-id')
                        ?.trim()
                    const upstreamRegion = response.headers
                        .get('x-upstream-region')
                        ?.trim()
                    const upstreamCfRay = response.headers
                        .get('x-upstream-cf-ray')
                        ?.trim()

                    if (
                        errorCode === 'MISSING_AUDIO_STREAM' ||
                        isMissingAudioStreamError(errorMessage)
                    ) {
                        return {
                            provider_error: {
                                message: errorMessage,
                                code: errorCode ?? 'MISSING_AUDIO_STREAM',
                                status: response.status,
                            },
                        }
                    }

                    const diagnosticParts = [
                        requestId ? `requestId=${requestId}` : null,
                        upstreamRequestId
                            ? `upstreamRequestId=${upstreamRequestId}`
                            : null,
                        upstreamRegion
                            ? `upstreamRegion=${upstreamRegion}`
                            : null,
                        upstreamCfRay ? `upstreamCfRay=${upstreamCfRay}` : null,
                    ].filter((part): part is string => !!part)
                    const diagnosticSuffix = diagnosticParts.length
                        ? ` [${diagnosticParts.join(', ')}]`
                        : ''
                    const error = new Error(
                        (rawResponseBody ||
                            `Upstream transcription failed with status ${response.status}`) +
                            diagnosticSuffix,
                    )

                    if (
                        MEDIA_TRANSCRIPTION_RETRYABLE_STATUSES.has(
                            response.status,
                        ) &&
                        attempt < maxAttempts
                    ) {
                        this.config.logger.warn(
                            '[media-transcription] retrying upstream transcription request after retryable response',
                            {
                                attempt,
                                maxAttempts,
                                status: response.status,
                                url,
                            },
                        )
                        lastError = error
                        await delay(300 * attempt)
                        continue
                    }

                    throw error
                }

                return JSON.parse(responseText) as MediaTranscriptionResponse
            } catch (error) {
                lastError = error
                if (isRetryableFetchFailure(error) && attempt < maxAttempts) {
                    this.config.logger.warn(
                        '[media-transcription] retrying upstream transcription request after transport failure',
                        { attempt, maxAttempts, error, url },
                    )
                    await delay(300 * attempt)
                    continue
                }

                if (error instanceof Error && error.name === 'AbortError') {
                    throw new Error(
                        `Media transcription request timed out after ${requestTimeoutMs}ms for ${url}`,
                    )
                }

                throw error
            } finally {
                clearTimeout(timeoutHandle)
            }
        }

        throw lastError instanceof Error
            ? lastError
            : new Error('Unknown media transcription request failure')
    }

    async transcribeMediaBytes(
        media: {
            bytes: Uint8Array
            mimeType: string
            fileName?: string
        },
        options?: MediaTranscriptionOptions,
    ): Promise<MediaTranscriptionResponse> {
        const mediaBase64 = encodeBytesBase64(media.bytes)
        return this.transcribeMediaUrl('__memex_media_bytes__', {
            ...options,
            mediaBytesPayload: {
                mediaBase64,
                mimeType: media.mimeType,
                fileName: media.fileName,
            },
        })
    }
}
