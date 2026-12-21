import type { MediaTranscriptionResponse } from '~/features/media-transcription/types'

type XaiSpeechToTextWord = {
    word?: unknown
    text?: unknown
    start?: unknown
    end?: unknown
    speaker?: unknown
}

type XaiSpeechToTextSegment = {
    text?: unknown
    start?: unknown
    end?: unknown
    speaker?: unknown
}

type XaiSpeechToTextResponsePayload = {
    text?: unknown
    language?: unknown
    duration?: unknown
    words?: unknown
    segments?: unknown
}

export interface XaiSpeechToTextServiceInterface {
    transcribeMediaUrl(
        url: string,
        options?: {
            language?: string
        },
    ): Promise<MediaTranscriptionResponse>
}

type XaiSpeechToTextServiceConfig = {
    apiKey: string
    endpointUrl?: string
    requestTimeoutMs?: number
}

const DEFAULT_XAI_STT_ENDPOINT_URL = 'https://api.x.ai/v1/stt'
const DEFAULT_XAI_STT_REQUEST_TIMEOUT_MS = 180_000
const MAX_SEGMENT_DURATION_SECONDS = 20
const MAX_WORD_GAP_SECONDS = 1.5

function toFiniteNumber(value: unknown): number | null {
    const parsed =
        typeof value === 'number' || typeof value === 'string'
            ? Number(value)
            : Number.NaN

    return Number.isFinite(parsed) ? parsed : null
}

function toText(value: unknown): string {
    return typeof value === 'string' ? value.trim() : ''
}

function appendWordText(parts: string[], text: string): void {
    if (!text) {
        return
    }

    if (parts.length === 0 || /^[.,!?;:%)]/.test(text)) {
        parts.push(text)
        return
    }

    parts.push(` ${text}`)
}

function normalizeSpeakerIds(
    words: XaiSpeechToTextWord[],
): Map<unknown, string> {
    const speakerIds = new Map<unknown, string>()
    for (const word of words) {
        if (word.speaker == null) {
            continue
        }
        if (!speakerIds.has(word.speaker)) {
            speakerIds.set(word.speaker, String(speakerIds.size + 1))
        }
    }

    return speakerIds
}

function mapWordsToSegments(
    words: XaiSpeechToTextWord[],
): NonNullable<MediaTranscriptionResponse['segments']> {
    const speakerIds = normalizeSpeakerIds(words)
    const out: NonNullable<MediaTranscriptionResponse['segments']> = []
    let current: {
        start: number
        end: number
        speakerId?: string
        parts: string[]
    } | null = null

    for (const word of words) {
        const text = toText(word.word ?? word.text)
        const start = toFiniteNumber(word.start)
        const end = toFiniteNumber(word.end)
        if (!text || start == null || end == null) {
            continue
        }

        const speakerId =
            word.speaker == null ? undefined : speakerIds.get(word.speaker)
        const startsNewSegment =
            !current ||
            current.speakerId !== speakerId ||
            start - current.end > MAX_WORD_GAP_SECONDS ||
            end - current.start > MAX_SEGMENT_DURATION_SECONDS

        if (startsNewSegment) {
            if (current) {
                const text = current.parts.join('').trim()
                if (text) {
                    out.push({
                        start: current.start,
                        end: current.end,
                        text,
                        ...(current.speakerId
                            ? { speakerId: current.speakerId }
                            : {}),
                    })
                }
            }

            current = {
                start,
                end,
                speakerId,
                parts: [],
            }
        }

        const activeSegment = current
        if (!activeSegment) {
            continue
        }
        appendWordText(activeSegment.parts, text)
        activeSegment.end = Math.max(activeSegment.end, end)
    }

    if (current) {
        const text = current.parts.join('').trim()
        if (text) {
            out.push({
                start: current.start,
                end: current.end,
                text,
                ...(current.speakerId ? { speakerId: current.speakerId } : {}),
            })
        }
    }

    return out
}

function mapProviderSegmentsToSegments(
    segments: XaiSpeechToTextSegment[],
): NonNullable<MediaTranscriptionResponse['segments']> {
    const speakerIds = normalizeSpeakerIds(segments)
    return segments
        .map((segment) => {
            const text = toText(segment.text)
            const start = toFiniteNumber(segment.start)
            const end = toFiniteNumber(segment.end)
            if (!text || start == null || end == null) {
                return null
            }

            const speakerId =
                segment.speaker == null
                    ? undefined
                    : speakerIds.get(segment.speaker)
            return {
                start,
                end,
                text,
                ...(speakerId ? { speakerId } : {}),
            }
        })
        .filter(
            (
                segment,
            ): segment is NonNullable<
                MediaTranscriptionResponse['segments']
            >[number] => segment != null,
        )
}

export function normalizeXaiSpeechToTextResponse(
    payload: unknown,
): MediaTranscriptionResponse {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        throw new Error('Malformed xAI speech-to-text response')
    }

    const record = payload as XaiSpeechToTextResponsePayload
    if (
        !('text' in record) &&
        !('words' in record) &&
        !('segments' in record) &&
        !('language' in record)
    ) {
        throw new Error('Malformed xAI speech-to-text response')
    }
    const text = toText(record.text)
    const language = toText(record.language)
    const words = Array.isArray(record.words)
        ? (record.words as XaiSpeechToTextWord[])
        : []
    const providerSegments = Array.isArray(record.segments)
        ? (record.segments as XaiSpeechToTextSegment[])
        : []

    const segments =
        words.length > 0
            ? mapWordsToSegments(words)
            : mapProviderSegmentsToSegments(providerSegments)

    if (!text && segments.length === 0 && record.text !== undefined) {
        return {
            text: '',
            segments: [],
            ...(language ? { transcription_info: { language } } : {}),
        }
    }

    const fallbackText = segments.map((segment) => segment.text).join(' ')
    return {
        text: text || fallbackText,
        segments,
        ...(language ? { transcription_info: { language } } : {}),
    }
}

function createAbortController(timeoutMs: number): {
    signal: AbortSignal
    cleanup: () => void
} {
    const controller = new AbortController()
    const timeout = setTimeout(() => {
        controller.abort()
    }, timeoutMs)

    return {
        signal: controller.signal,
        cleanup: () => clearTimeout(timeout),
    }
}

export class XaiSpeechToTextService implements XaiSpeechToTextServiceInterface {
    constructor(private readonly config: XaiSpeechToTextServiceConfig) {}

    async transcribeMediaUrl(
        url: string,
        options?: {
            language?: string
        },
    ): Promise<MediaTranscriptionResponse> {
        if (!this.config.apiKey?.trim()) {
            throw new Error('Missing XAI_API_KEY')
        }

        const timeoutMs =
            this.config.requestTimeoutMs ?? DEFAULT_XAI_STT_REQUEST_TIMEOUT_MS
        const requestAbortController = createAbortController(timeoutMs)
        const formData = new FormData()
        formData.set('url', url)
        formData.set('diarize', 'true')
        if (options?.language?.trim()) {
            formData.set('language', options.language.trim())
        }

        try {
            const response = await fetch(
                this.config.endpointUrl ?? DEFAULT_XAI_STT_ENDPOINT_URL,
                {
                    method: 'POST',
                    headers: {
                        Authorization: `Bearer ${this.config.apiKey}`,
                    },
                    body: formData,
                    signal: requestAbortController.signal,
                },
            )

            if (!response.ok) {
                const body = await response.text()
                throw new Error(
                    `xAI speech-to-text request failed with ${response.status}: ${body}`,
                )
            }

            return normalizeXaiSpeechToTextResponse(await response.json())
        } catch (error) {
            if (error instanceof Error && error.name === 'AbortError') {
                throw new Error(
                    `xAI speech-to-text request timed out after ${timeoutMs}ms`,
                )
            }
            throw error
        } finally {
            requestAbortController.cleanup()
        }
    }
}
