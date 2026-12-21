import { TranscribedMediaContentEntity } from '../page-interactions/types'
import { TranscriptSegment } from '../transcript-display/types'

export interface VideoMetadata {
    // Media source info
    current_src: string
    original_src: string | null
    all_sources: string[]
    poster_url: string | null

    // Intrinsic properties
    duration: number
    video_width: number
    video_height: number

    // DOM attributes
    dom_id: string | null
    dom_class_name: string | null
    data_attributes: Record<string, string>

    // Page context
    page_url: string
    page_title: string
    host_content_id: string
    host_content_type: 'page-url' | 'twitter-tweet' | 'unknown'
}

export interface MediaTranscription {
    id: string
    created_at: number
    updated_at: number
    transcript: TranscriptSegment[]
    transcript_text?: string
    metadata: TranscribedMediaContentEntity['metadata']
    identifiers: TranscribedMediaContentEntity['identifiers']
}

/**
 * Live transcription progress, written by the transcription server to a
 * content processing request while it transcribes a post's videos.
 */
export type TranscriptionProgressStage =
    | 'downloading'
    | 'transcribing'
    | 'identifying-speakers'

export interface MediaTranscriptionProgress {
    stage: TranscriptionProgressStage
    totalChunks: number | null
    completedChunks: number
    mediaDurationMs: number | null
}

export interface TranscriptionProgressChunk {
    mediaKey: string
    chunkIndex: number
    startMs: number
    endMs: number | null
    /** Times are seconds from the start of the whole video. */
    segments: Array<{ start: number; end: number | null; text: string }>
}

export interface ContentProcessingTranscriptionProgress {
    /** Keyed by media key: the video's index among the post's videos. */
    progressByMediaKey: Record<string, MediaTranscriptionProgress>
    chunks: TranscriptionProgressChunk[]
}

const STAGES = new Set<TranscriptionProgressStage>([
    'downloading',
    'transcribing',
    'identifying-speakers',
])

function isRecord(value: unknown): value is Record<string, unknown> {
    return value != null && typeof value === 'object' && !Array.isArray(value)
}

function toFiniteNumber(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * Parses a request's `transcription_progress` value: per media key, the
 * video's progress plus its transcribed chunks keyed by chunk index.
 */
export function parseContentProcessingTranscriptionProgress(
    value: unknown,
): ContentProcessingTranscriptionProgress {
    const progress: ContentProcessingTranscriptionProgress = {
        progressByMediaKey: {},
        chunks: [],
    }
    if (!isRecord(value)) {
        return progress
    }

    for (const [mediaKey, entry] of Object.entries(value)) {
        if (
            !isRecord(entry) ||
            !STAGES.has(entry.stage as TranscriptionProgressStage)
        ) {
            continue
        }
        progress.progressByMediaKey[mediaKey] = {
            stage: entry.stage as TranscriptionProgressStage,
            totalChunks: toFiniteNumber(entry.totalChunks),
            completedChunks: toFiniteNumber(entry.completedChunks) ?? 0,
            mediaDurationMs: toFiniteNumber(entry.mediaDurationMs),
        }
        if (isRecord(entry.chunks)) {
            progress.chunks.push(...parseChunks(mediaKey, entry.chunks))
        }
    }
    return progress
}

function parseChunks(
    mediaKey: string,
    chunksByIndex: Record<string, unknown>,
): TranscriptionProgressChunk[] {
    return Object.entries(chunksByIndex).flatMap(
        ([indexKey, chunk]): TranscriptionProgressChunk[] => {
            const chunkIndex = Number(indexKey)
            const startMs = isRecord(chunk)
                ? toFiniteNumber(chunk.startMs)
                : null
            if (
                !isRecord(chunk) ||
                !Number.isInteger(chunkIndex) ||
                chunkIndex < 0 ||
                startMs == null
            ) {
                return []
            }
            return [
                {
                    mediaKey,
                    chunkIndex,
                    startMs,
                    endMs: toFiniteNumber(chunk.endMs),
                    segments: parseSegments(chunk.segments),
                },
            ]
        },
    )
}

function parseSegments(value: unknown): TranscriptionProgressChunk['segments'] {
    if (!Array.isArray(value)) {
        return []
    }
    return value.flatMap((segment) => {
        const start = isRecord(segment) ? toFiniteNumber(segment.start) : null
        if (
            !isRecord(segment) ||
            start == null ||
            typeof segment.text !== 'string'
        ) {
            return []
        }
        return [{ start, end: toFiniteNumber(segment.end), text: segment.text }]
    })
}
