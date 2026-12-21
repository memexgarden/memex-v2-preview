import type {
    ImageMediaEntry,
    TweetContentEntity,
    TweetMediaEntry,
    TweetYoutubeMediaEntry,
    VideoMediaEntry,
} from '../../page-interactions/types'
import {
    normalizeStructuredVideoChapterMap,
    normalizeStructuredVideoSummaryMap,
} from '@app/common/utils/video-summary-data'
import type { LegacyImageAnalysis } from '../types'
import { isTranscriptBodyRef } from '@app/common/features/content-bodies/types'

export function isNonEmptyString(value: unknown): value is string {
    return typeof value === 'string' && value.trim().length > 0
}

export function isTwitterTranscriptMap(
    value: unknown,
): value is VideoMediaEntry['transcript'] {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return false
    }

    return Object.values(value as Record<string, unknown>).some(
        (segments) => Array.isArray(segments) && segments.length > 0,
    )
}

export function normalizeTwitterImageAnalysis(
    value: unknown,
): LegacyImageAnalysis {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return {}
    }

    const normalized: LegacyImageAnalysis = {}
    for (const [key, rawEntry] of Object.entries(
        value as Record<string, unknown>,
    )) {
        if (!isNonEmptyString(key)) {
            continue
        }
        if (
            !rawEntry ||
            typeof rawEntry !== 'object' ||
            Array.isArray(rawEntry)
        ) {
            continue
        }

        const description = (rawEntry as { description?: unknown }).description
        if (!isNonEmptyString(description)) {
            continue
        }

        normalized[key.trim()] = {
            description: description.trim(),
        }
    }

    return normalized
}

function normalizeTwitterImageMediaEntry(
    value: unknown,
    legacyImageAnalysis: LegacyImageAnalysis,
): ImageMediaEntry | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return null
    }

    const entry = value as Record<string, unknown>
    const originalUrl = isNonEmptyString(entry.original_url)
        ? entry.original_url.trim()
        : undefined
    const description = isNonEmptyString(entry.description)
        ? entry.description.trim()
        : originalUrl
          ? legacyImageAnalysis[originalUrl]?.description
          : undefined
    const assetId = isNonEmptyString(entry.asset_id)
        ? entry.asset_id.trim()
        : undefined

    if (!originalUrl && !assetId && !description) {
        return null
    }

    return {
        type: 'image',
        ...(assetId ? { asset_id: assetId } : {}),
        ...(originalUrl ? { original_url: originalUrl } : {}),
        ...(description ? { description } : {}),
    }
}

function normalizeTweetVideoEntry(value: unknown): VideoMediaEntry | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return null
    }

    const entry = value as Record<string, unknown>
    const rawVariants = Array.isArray(entry.variants) ? entry.variants : []
    const mp4Variants = rawVariants
        .map((variant) => {
            if (
                !variant ||
                typeof variant !== 'object' ||
                Array.isArray(variant)
            ) {
                return null
            }

            const record = variant as Record<string, unknown>
            if (
                !isNonEmptyString(record.url) ||
                !isNonEmptyString(record.content_type) ||
                record.content_type.trim() !== 'video/mp4'
            ) {
                return null
            }

            return {
                url: record.url.trim(),
                ...(typeof record.bitrate === 'number' &&
                Number.isFinite(record.bitrate)
                    ? { bitrate: record.bitrate }
                    : {}),
            }
        })
        .filter(
            (variant): variant is { url: string; bitrate?: number } =>
                variant != null,
        )
        .sort((a, b) => (a.bitrate ?? 0) - (b.bitrate ?? 0))

    const originalUrlFromEntry = isNonEmptyString(entry.original_url)
        ? entry.original_url.trim()
        : undefined
    const audioUrl = isNonEmptyString(entry.audio_url)
        ? entry.audio_url.trim()
        : undefined
    const legacyTranscriptUrl = isNonEmptyString(entry.transcript_url)
        ? entry.transcript_url.trim()
        : undefined
    const legacyPreviewUrl = isNonEmptyString(entry.preview_url)
        ? entry.preview_url.trim()
        : undefined
    const thumbnail = normalizeTwitterImageMediaEntry(
        entry.thumbnail ??
            (legacyPreviewUrl
                ? {
                      type: 'image',
                      original_url: legacyPreviewUrl,
                  }
                : undefined),
        {},
    )
    const highestQualityVariantUrl = mp4Variants[mp4Variants.length - 1]?.url
    const originalUrl =
        originalUrlFromEntry ?? highestQualityVariantUrl ?? legacyTranscriptUrl
    const summaryData = normalizeStructuredVideoSummaryMap(entry.summary_data)
    const chapterData = normalizeStructuredVideoChapterMap(entry.chapter_data)
    const transcriptStatus = isNonEmptyString(entry.transcript_status)
        ? entry.transcript_status.trim()
        : undefined
    const transcriptError = isNonEmptyString(entry.transcript_error)
        ? entry.transcript_error.trim()
        : undefined

    if (!thumbnail && !originalUrl) {
        return null
    }

    return {
        type: 'video',
        ...(originalUrl ? { original_url: originalUrl } : {}),
        ...((audioUrl ?? legacyTranscriptUrl)
            ? { audio_url: audioUrl ?? legacyTranscriptUrl }
            : {}),
        ...(thumbnail ? { thumbnail } : {}),
        ...(typeof entry.duration === 'number' &&
        Number.isFinite(entry.duration)
            ? { duration: entry.duration }
            : {}),
        ...(entry.transcript &&
        typeof entry.transcript === 'object' &&
        !Array.isArray(entry.transcript)
            ? { transcript: entry.transcript as VideoMediaEntry['transcript'] }
            : {}),
        ...(isTranscriptBodyRef(entry.transcript_ref)
            ? { transcript_ref: entry.transcript_ref }
            : {}),
        ...(transcriptStatus === 'available' ||
        transcriptStatus === 'empty' ||
        transcriptStatus === 'unavailable' ||
        transcriptStatus === 'failed'
            ? {
                  transcript_status:
                      transcriptStatus as VideoMediaEntry['transcript_status'],
              }
            : {}),
        ...(transcriptError ? { transcript_error: transcriptError } : {}),
        ...(entry.summary &&
        typeof entry.summary === 'object' &&
        !Array.isArray(entry.summary)
            ? { summary: entry.summary as VideoMediaEntry['summary'] }
            : {}),
        ...(Object.keys(summaryData).length > 0
            ? { summary_data: summaryData }
            : {}),
        ...(Object.keys(chapterData).length > 0
            ? { chapter_data: chapterData }
            : {}),
    }
}

function normalizeTwitterYoutubeMediaEntry(
    value: unknown,
): TweetYoutubeMediaEntry | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return null
    }

    const entry = value as Record<string, unknown>
    const assetId = isNonEmptyString(entry.asset_id)
        ? entry.asset_id.trim()
        : undefined
    const originalUrl = isNonEmptyString(entry.original_url)
        ? entry.original_url.trim()
        : undefined

    if (!assetId && !originalUrl) {
        return null
    }

    return {
        type: 'youtube',
        ...(assetId ? { asset_id: assetId } : {}),
        ...(originalUrl ? { original_url: originalUrl } : {}),
    }
}

export function buildLegacyTwitterImageMediaEntries(
    images: unknown,
    legacyImageAnalysis: LegacyImageAnalysis,
): ImageMediaEntry[] {
    if (!Array.isArray(images)) {
        return []
    }

    const entries: Array<ImageMediaEntry | null> = images.map((value) => {
        if (!isNonEmptyString(value)) {
            return null
        }

        const originalUrl = value.trim()
        const description = legacyImageAnalysis[originalUrl]?.description

        return {
            type: 'image',
            original_url: originalUrl,
            ...(description ? { description } : {}),
        }
    })

    return entries.filter((entry): entry is ImageMediaEntry => entry != null)
}

export function buildLegacyTwitterVideoMediaEntries(
    videos: unknown,
): VideoMediaEntry[] {
    if (!Array.isArray(videos)) {
        return []
    }

    return videos
        .map((video) => normalizeTweetVideoEntry(video))
        .filter((entry): entry is VideoMediaEntry => entry != null)
}

export function getTwitterMediaKey(entry: TweetMediaEntry): string | null {
    if (entry.type === 'image') {
        return entry.asset_id ?? entry.original_url ?? null
    }

    if (entry.type === 'youtube') {
        return entry.asset_id ?? entry.original_url ?? null
    }

    return (
        entry.thumbnail?.asset_id ??
        entry.thumbnail?.original_url ??
        entry.original_url ??
        null
    )
}

export function normalizeTwitterMediaFromArray(
    media: unknown,
    legacyImageAnalysis: LegacyImageAnalysis,
): TweetContentEntity['media'] {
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
                return normalizeTwitterImageMediaEntry(
                    record,
                    legacyImageAnalysis,
                )
            }
            if (record.type === 'video') {
                return normalizeTweetVideoEntry(record)
            }
            if (record.type === 'youtube') {
                return normalizeTwitterYoutubeMediaEntry(record)
            }
            return null
        })
        .filter((entry): entry is TweetMediaEntry => entry != null)
}
