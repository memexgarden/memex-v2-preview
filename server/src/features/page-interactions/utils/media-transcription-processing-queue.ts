import { mediaEntryHasStoredTranscript } from './has-stored-transcript'

export const MEDIA_TRANSCRIPTION_SOURCE = 'media-transcription'

export type MediaTranscriptionReason = 'insert' | 'update'

export type MediaTranscriptionSource = {
    type: 'url'
    urls: string[]
}

export interface MediaTranscriptionInput {
    version: 1
    kind: 'mediaTranscription'
    mediaIndex: number
    source: MediaTranscriptionSource
}

export type MediaTranscriptionPayload = MediaTranscriptionInput & {
    entity_id: string
    type: string
    reason: MediaTranscriptionReason
    skipBilling?: boolean
}

export interface MediaTranscriptionRequestRow {
    id: string
    source?: string
    original_payload: unknown
    overall_status: string
    enrichment_status?: string
    fetch_attempts?: number
    created_at: string
}

export type MediaTranscriptionPayloadMetadata = MediaTranscriptionInput & {
    reason: MediaTranscriptionReason
    skipBilling?: boolean
}

export interface ClaimedMediaTranscriptionRequest {
    id: string
    metadata: MediaTranscriptionPayloadMetadata
}

function getFiniteNumber(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isFinite(value)
        ? value
        : undefined
}

function getString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim().length > 0
        ? value.trim()
        : undefined
}

function getRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null
}

function getReason(record: Record<string, unknown>): MediaTranscriptionReason {
    return record.reason === 'insert' ? 'insert' : 'update'
}

function getSourceMetadata(source: unknown): MediaTranscriptionSource | null {
    const sourceRecord = getRecord(source)
    if (!sourceRecord) {
        return null
    }

    const sourceType = getString(sourceRecord.type)
    if (sourceType === 'url') {
        const urls = Array.isArray(sourceRecord.urls)
            ? [
                  ...new Set(
                      sourceRecord.urls
                          .map(getString)
                          .filter((url): url is string => Boolean(url)),
                  ),
              ]
            : []
        return urls.length > 0 ? { type: 'url', urls } : null
    }

    return null
}

export function getMediaTranscriptionPayloadMetadata(
    payload: unknown,
): MediaTranscriptionPayloadMetadata | null {
    const record = getRecord(payload)
    if (!record || getString(record.kind) !== 'mediaTranscription') {
        return null
    }

    const mediaIndex = getFiniteNumber(record.mediaIndex)
    if (mediaIndex == null || mediaIndex < 0) {
        return null
    }

    const source = getSourceMetadata(record.source)
    if (!source) {
        return null
    }

    return {
        version: 1,
        kind: 'mediaTranscription',
        mediaIndex: Math.trunc(mediaIndex),
        source,
        reason: getReason(record),
        ...(record.skipBilling === true ? { skipBilling: true } : {}),
    }
}

export function getMediaTranscriptionDedupeKey(
    input: MediaTranscriptionInput,
): string {
    return [
        input.kind,
        input.mediaIndex,
        input.source.type,
        input.source.urls.map((url) => url.trim()).join('|'),
    ].join(':')
}

function compareMediaTranscriptionRows<
    T extends Pick<
        MediaTranscriptionRequestRow,
        'original_payload' | 'created_at'
    >,
>(left: T, right: T): number {
    const leftMetadata = getMediaTranscriptionPayloadMetadata(
        left.original_payload,
    )
    const rightMetadata = getMediaTranscriptionPayloadMetadata(
        right.original_payload,
    )

    if (
        leftMetadata &&
        rightMetadata &&
        leftMetadata.mediaIndex !== rightMetadata.mediaIndex
    ) {
        return leftMetadata.mediaIndex - rightMetadata.mediaIndex
    }

    return Date.parse(left.created_at) - Date.parse(right.created_at)
}

export function sortMediaTranscriptionRows<
    T extends Pick<
        MediaTranscriptionRequestRow,
        'original_payload' | 'created_at'
    >,
>(rows: T[]): T[] {
    return [...rows].sort(compareMediaTranscriptionRows)
}

export function getMediaDurationMs(value: unknown): number | undefined {
    const record = getRecord(value)
    const durationMs = getFiniteNumber(record?.duration_ms)
    if (durationMs != null && durationMs >= 0) {
        return Math.round(durationMs)
    }

    const durationSeconds = getFiniteNumber(record?.duration)
    if (durationSeconds != null && durationSeconds >= 0) {
        return Math.round(durationSeconds * 1000)
    }

    return undefined
}

function isLikelyLongRunningMediaTranscription(params: {
    urls: string[]
    durationMs?: number
}): boolean {
    if (params.urls.some((url) => url.trim().toLowerCase().includes('.m3u8'))) {
        return true
    }

    return (
        typeof params.durationMs === 'number' &&
        Number.isFinite(params.durationMs) &&
        params.durationMs >= 10 * 60 * 1000
    )
}

function shouldQueueMediaTranscription(params: {
    contentType: string
    urls: string[]
    durationMs?: number
}): boolean {
    if (params.contentType === 'instagram') {
        return true
    }

    return isLikelyLongRunningMediaTranscription(params)
}

export function getContentMediaForTranscriptionProcessing(params: {
    contentType: string
    entity: unknown
}): MediaTranscriptionInput[] {
    const entity = getRecord(params.entity)
    if (!entity) {
        return []
    }

    const media = Array.isArray(entity.media) ? entity.media : []
    return media.flatMap((entry, mediaIndex) => {
        const record = getRecord(entry)
        if (!record) {
            return []
        }

        if (getString(record.type) !== 'video') {
            return []
        }
        if (mediaEntryHasStoredTranscript(record)) {
            return []
        }

        const audioUrl = getString(record.audio_url)
        const originalUrl = getString(record.original_url)
        const urls = (
            params.contentType === 'instagram'
                ? [originalUrl, audioUrl]
                : [audioUrl, originalUrl]
        ).filter((url, index, values): url is string => {
            return Boolean(url && values.indexOf(url) === index)
        })
        if (urls.length === 0) {
            return []
        }
        if (
            !shouldQueueMediaTranscription({
                contentType: params.contentType,
                urls,
                durationMs: getMediaDurationMs(record),
            })
        ) {
            return []
        }

        return [
            {
                version: 1,
                kind: 'mediaTranscription' as const,
                mediaIndex,
                source: {
                    type: 'url' as const,
                    urls,
                },
            },
        ]
    })
}
