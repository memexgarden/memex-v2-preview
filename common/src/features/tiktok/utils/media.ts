import type {
    ImageMediaEntry,
    SocialPostMediaEntry,
    TiktokContentEntity,
    VideoMediaEntry,
} from '../../page-interactions/types'
import { isTranscriptBodyRef } from '../../content-bodies/utils'

type LegacyTiktokShape = {
    media?: unknown
    coverImage?: unknown
    videoUrl?: unknown
    audioUrl?: unknown
    transcript?: unknown
}

function isNonEmptyString(value: unknown): value is string {
    return typeof value === 'string' && value.trim().length > 0
}

function normalizeTiktokImageMediaEntry(
    value: unknown,
): ImageMediaEntry | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return null
    }

    const entry = value as Record<string, unknown>
    const assetId = isNonEmptyString(entry.asset_id)
        ? entry.asset_id.trim()
        : isNonEmptyString(entry.id)
          ? entry.id.trim()
          : null
    const originalUrl = isNonEmptyString(entry.original_url)
        ? entry.original_url.trim()
        : undefined
    const description = isNonEmptyString(entry.description)
        ? entry.description.trim()
        : undefined

    if (!assetId && !originalUrl) {
        return null
    }

    return {
        type: 'image',
        ...(assetId ? { asset_id: assetId } : {}),
        ...(originalUrl ? { original_url: originalUrl } : {}),
        ...(description ? { description } : {}),
    }
}

function normalizeTiktokVideoMediaEntry(
    value: unknown,
): VideoMediaEntry | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return null
    }

    const entry = value as Record<string, unknown>
    const originalUrl = isNonEmptyString(entry.original_url)
        ? entry.original_url.trim()
        : isNonEmptyString(entry.videoUrl)
          ? entry.videoUrl.trim()
          : undefined
    const audioUrl = isNonEmptyString(entry.audio_url)
        ? entry.audio_url.trim()
        : entry.audio_file &&
            typeof entry.audio_file === 'object' &&
            !Array.isArray(entry.audio_file) &&
            isNonEmptyString(
                (entry.audio_file as { original_url?: unknown }).original_url,
            )
          ? (
                entry.audio_file as {
                    original_url: string
                }
            ).original_url.trim()
          : isNonEmptyString(entry.audioUrl)
            ? entry.audioUrl.trim()
            : undefined
    const thumbnail = normalizeTiktokImageMediaEntry(
        entry.thumbnail ?? entry.coverImage,
    )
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
        !summary
    ) {
        return null
    }

    return {
        type: 'video',
        ...(originalUrl ? { original_url: originalUrl } : {}),
        ...(audioUrl ? { audio_url: audioUrl } : {}),
        ...(typeof entry.duration === 'number'
            ? { duration: entry.duration }
            : {}),
        ...(typeof entry.duration_ms === 'number'
            ? { duration_ms: entry.duration_ms }
            : {}),
        ...(thumbnail ? { thumbnail } : {}),
        ...(transcript ? { transcript } : {}),
        ...(transcriptRef ? { transcript_ref: transcriptRef } : {}),
        ...(summary ? { summary } : {}),
    }
}

function buildLegacyTiktokMediaEntries(
    shape: LegacyTiktokShape,
): SocialPostMediaEntry[] {
    const legacyVideo = normalizeTiktokVideoMediaEntry({
        type: 'video',
        videoUrl: shape.videoUrl,
        audioUrl: shape.audioUrl,
        coverImage: shape.coverImage,
        transcript: shape.transcript,
    })

    return legacyVideo ? [legacyVideo] : []
}

function normalizeTiktokMediaFromArray(media: unknown): SocialPostMediaEntry[] {
    if (!Array.isArray(media)) {
        return []
    }

    return media
        .map((entry) => {
            if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
                return null
            }

            const record = entry as Record<string, unknown>
            if (record.type === 'image') {
                return normalizeTiktokImageMediaEntry(record)
            }
            if (record.type === 'video') {
                return normalizeTiktokVideoMediaEntry(record)
            }

            return null
        })
        .filter((entry): entry is SocialPostMediaEntry => entry != null)
}

function getTiktokMediaKey(entry: SocialPostMediaEntry): string | null {
    if (entry.type === 'image') {
        return entry.asset_id ?? entry.original_url ?? null
    }

    return entry.thumbnail?.asset_id ?? entry.original_url ?? null
}

export function normalizeTiktokMediaEntries(
    value: LegacyTiktokShape | unknown,
): TiktokContentEntity['media'] {
    const shape =
        value && typeof value === 'object' && !Array.isArray(value)
            ? (value as LegacyTiktokShape)
            : {}

    const combined = [
        ...normalizeTiktokMediaFromArray(shape.media),
        ...buildLegacyTiktokMediaEntries(shape),
    ]

    const deduped: SocialPostMediaEntry[] = []
    const seenKeys = new Set<string>()

    for (const entry of combined) {
        const key = getTiktokMediaKey(entry)
        if (key && seenKeys.has(key)) {
            continue
        }
        if (key) {
            seenKeys.add(key)
        }
        deduped.push(entry)
    }

    return deduped
}

export function extractTiktokImageMediaEntries(
    value: LegacyTiktokShape | unknown,
): ImageMediaEntry[] {
    return normalizeTiktokMediaEntries(value).filter(
        (entry): entry is ImageMediaEntry => entry.type === 'image',
    )
}

export function extractTiktokVideoMediaEntries(
    value: LegacyTiktokShape | unknown,
): VideoMediaEntry[] {
    return normalizeTiktokMediaEntries(value).filter(
        (entry): entry is VideoMediaEntry => entry.type === 'video',
    )
}

export function extractTiktokVideoThumbnailEntries(
    value: LegacyTiktokShape | unknown,
): ImageMediaEntry[] {
    return extractTiktokVideoMediaEntries(value)
        .map((entry) => entry.thumbnail)
        .filter((entry): entry is ImageMediaEntry => entry != null)
}

export function extractPrimaryTiktokVideoEntry(
    value: LegacyTiktokShape | unknown,
): VideoMediaEntry | null {
    return extractTiktokVideoMediaEntries(value)[0] ?? null
}
