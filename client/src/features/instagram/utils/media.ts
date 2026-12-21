import type {
    ImageMediaEntry,
    InstagramContentEntity,
    SocialPostMediaEntry,
    VideoMediaEntry,
} from '@app/common/features/page-interactions/types'
import { isTranscriptBodyRef } from '@app/common/features/content-bodies/utils'

type LegacyInstagramMediaShape = {
    media?: unknown
}

function isNonEmptyString(value: unknown): value is string {
    return typeof value === 'string' && value.trim().length > 0
}

function getFiniteNumber(value: unknown): number | undefined {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value
    }
    if (typeof value === 'string' && value.trim().length > 0) {
        const parsed = Number(value)
        return Number.isFinite(parsed) ? parsed : undefined
    }
    return undefined
}

function normalizeInstagramImageMediaEntry(
    value: unknown,
): ImageMediaEntry | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return null
    }

    const entry = value as Record<string, unknown>
    const assetId = isNonEmptyString(entry.asset_id)
        ? entry.asset_id.trim()
        : undefined
    const originalUrl = isNonEmptyString(entry.original_url)
        ? entry.original_url.trim()
        : isNonEmptyString(entry.url)
          ? entry.url.trim()
          : undefined
    const description = isNonEmptyString(entry.description)
        ? entry.description.trim()
        : undefined

    if (!assetId && !originalUrl && !description) {
        return null
    }

    return {
        type: 'image',
        ...(assetId ? { asset_id: assetId } : {}),
        ...(originalUrl ? { original_url: originalUrl } : {}),
        ...(description ? { description } : {}),
    }
}

function normalizeInstagramVideoMediaEntry(
    value: unknown,
): VideoMediaEntry | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return null
    }

    const entry = value as Record<string, unknown>
    const originalUrl = isNonEmptyString(entry.original_url)
        ? entry.original_url.trim()
        : isNonEmptyString(entry.url)
          ? entry.url.trim()
          : undefined
    const thumbnail = normalizeInstagramImageMediaEntry(entry.thumbnail)
    const duration =
        getFiniteNumber(entry.duration) ??
        getFiniteNumber(entry.duration_seconds) ??
        getFiniteNumber(entry.durationSeconds)
    const durationMs =
        getFiniteNumber(entry.duration_ms) ??
        getFiniteNumber(entry.durationMillis) ??
        getFiniteNumber(entry.duration_millis)
    const transcript =
        entry.transcript &&
        typeof entry.transcript === 'object' &&
        !Array.isArray(entry.transcript)
            ? (entry.transcript as VideoMediaEntry['transcript'])
            : undefined
    const transcriptRef = isTranscriptBodyRef(entry.transcript_ref)
        ? entry.transcript_ref
        : undefined
    const summary =
        entry.summary &&
        typeof entry.summary === 'object' &&
        !Array.isArray(entry.summary)
            ? (entry.summary as VideoMediaEntry['summary'])
            : undefined

    if (
        !originalUrl &&
        !thumbnail &&
        !transcript &&
        !transcriptRef &&
        !summary &&
        duration == null &&
        durationMs == null
    ) {
        return null
    }

    return {
        type: 'video',
        ...(originalUrl ? { original_url: originalUrl } : {}),
        ...(thumbnail ? { thumbnail } : {}),
        ...(duration != null ? { duration } : {}),
        ...(durationMs != null ? { duration_ms: durationMs } : {}),
        ...(transcript ? { transcript } : {}),
        ...(transcriptRef ? { transcript_ref: transcriptRef } : {}),
        ...(summary ? { summary } : {}),
    }
}

export function normalizeInstagramMediaEntries(
    value: LegacyInstagramMediaShape | unknown,
): InstagramContentEntity['media'] {
    const shape =
        value && typeof value === 'object' && !Array.isArray(value)
            ? (value as LegacyInstagramMediaShape)
            : {}
    const media = Array.isArray(shape.media) ? shape.media : []

    return media
        .map((entry) => {
            if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
                return null
            }

            const record = entry as Record<string, unknown>
            if (record.type === 'image') {
                return normalizeInstagramImageMediaEntry(record)
            }
            if (record.type === 'video') {
                return normalizeInstagramVideoMediaEntry(record)
            }

            return null
        })
        .filter((entry): entry is SocialPostMediaEntry => entry != null)
}

export function extractInstagramImageMediaEntries(
    value: LegacyInstagramMediaShape | unknown,
): ImageMediaEntry[] {
    return normalizeInstagramMediaEntries(value).filter(
        (entry): entry is ImageMediaEntry => entry.type === 'image',
    )
}

export function extractInstagramVideoMediaEntries(
    value: LegacyInstagramMediaShape | unknown,
): VideoMediaEntry[] {
    return normalizeInstagramMediaEntries(value).filter(
        (entry): entry is VideoMediaEntry => entry.type === 'video',
    )
}

export function extractInstagramVideoThumbnailEntries(
    value: LegacyInstagramMediaShape | unknown,
): ImageMediaEntry[] {
    return extractInstagramVideoMediaEntries(value)
        .map((entry) => entry.thumbnail)
        .filter((entry): entry is ImageMediaEntry => entry != null)
}
