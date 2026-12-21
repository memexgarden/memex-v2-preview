import type {
    ImageMediaEntry,
    RedditContentEntity,
    SocialPostMediaEntry,
    VideoMediaEntry,
} from '../../page-interactions/types'
import { decodeHTML } from '../../../utils/html-utils'
import { isTranscriptBodyRef } from '@app/common/features/content-bodies/types'

type LegacyRedditImageAnalysis = Record<string, { description: string }>
type LegacyRedditMediaShape = {
    media?: unknown
    media_urls?: unknown
    videos?: unknown
    image_analysis?: unknown
}

export function getRedditTranscriptSourceUrl(
    video: Pick<VideoMediaEntry, 'audio_url' | 'audio_file' | 'original_url'>,
): string | undefined {
    return (
        video.audio_url?.trim() ||
        video.audio_file?.original_url?.trim() ||
        video.original_url?.trim() ||
        undefined
    )
}

function isNonEmptyString(value: unknown): value is string {
    return typeof value === 'string' && value.trim().length > 0
}

function normalizeMediaUrl(value: unknown): string | undefined {
    if (!isNonEmptyString(value)) {
        return undefined
    }

    let normalized = value.trim()
    for (let pass = 0; pass < 3; pass += 1) {
        const decoded = decodeHTML(normalized).trim()
        if (!decoded || decoded === normalized) {
            normalized = decoded
            break
        }
        normalized = decoded
    }
    return normalized.length > 0 ? normalized : undefined
}

function getRedditImageIdentityFromUrl(url: string): string | undefined {
    try {
        const parsed = new URL(url)
        if (
            parsed.hostname !== 'i.redd.it' &&
            parsed.hostname !== 'preview.redd.it'
        ) {
            return undefined
        }

        const fileName = parsed.pathname
            .split('/')
            .map((part) => part.trim())
            .filter(Boolean)
            .at(-1)
        if (!fileName) {
            return undefined
        }

        const identity = fileName.split('.')[0]?.trim()
        return identity && identity.length > 0 ? identity : undefined
    } catch {
        return undefined
    }
}

function getImageUrlPreferenceScore(url: string | undefined): number {
    if (!url) {
        return 0
    }

    try {
        const parsed = new URL(url)
        if (parsed.hostname === 'i.redd.it') {
            return 3
        }
        if (parsed.hostname === 'preview.redd.it') {
            return 2
        }
    } catch {
        return 1
    }

    return 1
}

function mergeImageEntries(
    existing: ImageMediaEntry,
    incoming: ImageMediaEntry,
): ImageMediaEntry {
    const existingScore = getImageUrlPreferenceScore(existing.original_url)
    const incomingScore = getImageUrlPreferenceScore(incoming.original_url)
    const preferred = incomingScore > existingScore ? incoming : existing
    const secondary = preferred === existing ? incoming : existing
    const description =
        incoming.description?.trim() || existing.description?.trim()

    return {
        type: 'image',
        ...(preferred.asset_id || secondary.asset_id
            ? {
                  asset_id: preferred.asset_id ?? secondary.asset_id,
              }
            : {}),
        ...(preferred.original_url || secondary.original_url
            ? {
                  original_url:
                      preferred.original_url ?? secondary.original_url,
              }
            : {}),
        ...(description ? { description } : {}),
    }
}

function normalizeLegacyImageAnalysis(
    value: unknown,
): LegacyRedditImageAnalysis {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return {}
    }

    const normalized: LegacyRedditImageAnalysis = {}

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

        const normalizedKey = normalizeMediaUrl(key) ?? key.trim()
        normalized[normalizedKey] = {
            description: description.trim(),
        }
    }

    return normalized
}

function normalizeImageEntry(
    value: unknown,
    legacyImageAnalysis: LegacyRedditImageAnalysis,
): ImageMediaEntry | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return null
    }

    const entry = value as Record<string, unknown>
    const originalUrl = normalizeMediaUrl(entry.original_url)
    const assetId = isNonEmptyString(entry.asset_id)
        ? entry.asset_id.trim()
        : undefined
    const description = isNonEmptyString(entry.description)
        ? entry.description.trim()
        : originalUrl
          ? legacyImageAnalysis[originalUrl]?.description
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

function normalizeVideoEntry(
    value: unknown,
    legacyImageAnalysis: LegacyRedditImageAnalysis,
): VideoMediaEntry | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return null
    }

    const entry = value as Record<string, unknown>
    const originalUrl =
        normalizeMediaUrl(entry.original_url) ?? normalizeMediaUrl(entry.url)
    const previewUrl = normalizeMediaUrl(entry.preview_url)
    const assetId = isNonEmptyString(entry.asset_id)
        ? entry.asset_id.trim()
        : undefined
    const audioUrlFromEntry = normalizeMediaUrl(entry.audio_url)
    const audioFile =
        entry.audio_file &&
        typeof entry.audio_file === 'object' &&
        !Array.isArray(entry.audio_file)
            ? {
                  original_url: isNonEmptyString(
                      (entry.audio_file as { original_url?: unknown })
                          .original_url,
                  )
                      ? normalizeMediaUrl(
                            (entry.audio_file as { original_url: string })
                                .original_url,
                        )
                      : undefined,
                  asset_id: isNonEmptyString(
                      (entry.audio_file as { asset_id?: unknown }).asset_id,
                  )
                      ? (
                            entry.audio_file as { asset_id: string }
                        ).asset_id.trim()
                      : undefined,
              }
            : audioUrlFromEntry
              ? {
                    original_url: audioUrlFromEntry,
                }
              : undefined
    const audioUrl = audioUrlFromEntry ?? audioFile?.original_url
    const thumbnail =
        previewUrl != null
            ? normalizeImageEntry(
                  {
                      original_url: previewUrl,
                  },
                  legacyImageAnalysis,
              )
            : normalizeImageEntry(entry.thumbnail, legacyImageAnalysis)

    if (!assetId && !originalUrl && !thumbnail) {
        return null
    }

    return {
        type: 'video',
        ...(assetId ? { asset_id: assetId } : {}),
        ...(originalUrl ? { original_url: originalUrl } : {}),
        ...(audioUrl ? { audio_url: audioUrl } : {}),
        ...(audioFile?.original_url || audioFile?.asset_id
            ? { audio_file: audioFile }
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
        ...(entry.summary &&
        typeof entry.summary === 'object' &&
        !Array.isArray(entry.summary)
            ? { summary: entry.summary as VideoMediaEntry['summary'] }
            : {}),
    }
}

function getMediaKey(entry: SocialPostMediaEntry): string | null {
    if (entry.type === 'image') {
        if (entry.original_url) {
            const redditImageIdentity = getRedditImageIdentityFromUrl(
                entry.original_url,
            )
            if (redditImageIdentity) {
                return `reddit-image:${redditImageIdentity}`
            }
        }

        return entry.asset_id ?? entry.original_url ?? null
    }

    return (
        entry.asset_id ??
        entry.thumbnail?.asset_id ??
        entry.thumbnail?.original_url ??
        entry.original_url ??
        null
    )
}

function normalizeMediaArray(
    media: unknown,
    legacyImageAnalysis: LegacyRedditImageAnalysis,
): SocialPostMediaEntry[] {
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
                return normalizeImageEntry(record, legacyImageAnalysis)
            }
            if (record.type === 'video') {
                return normalizeVideoEntry(record, legacyImageAnalysis)
            }

            return null
        })
        .filter((entry): entry is SocialPostMediaEntry => entry != null)
}

function buildLegacyImageEntries(
    mediaUrls: unknown,
    legacyImageAnalysis: LegacyRedditImageAnalysis,
): ImageMediaEntry[] {
    if (!Array.isArray(mediaUrls)) {
        return []
    }

    const entries = mediaUrls.map((value): ImageMediaEntry | null => {
        const originalUrl = normalizeMediaUrl(value)
        if (!originalUrl) {
            return null
        }
        const description = legacyImageAnalysis[originalUrl]?.description

        return {
            type: 'image' as const,
            original_url: originalUrl,
            ...(description ? { description } : {}),
        }
    })

    return entries.filter((entry): entry is ImageMediaEntry => entry != null)
}

function buildLegacyVideoEntries(
    videos: unknown,
    legacyImageAnalysis: LegacyRedditImageAnalysis,
): VideoMediaEntry[] {
    if (!Array.isArray(videos)) {
        return []
    }

    return videos
        .map((video) => normalizeVideoEntry(video, legacyImageAnalysis))
        .filter((entry): entry is VideoMediaEntry => entry != null)
}

export function normalizeRedditMediaEntries(
    value: LegacyRedditMediaShape | unknown,
): NonNullable<RedditContentEntity['media']> {
    if (Array.isArray(value)) {
        return normalizeMediaArray(value, {})
    }

    const shape =
        value && typeof value === 'object' && !Array.isArray(value)
            ? (value as LegacyRedditMediaShape)
            : {}
    const legacyImageAnalysis = normalizeLegacyImageAnalysis(
        shape.image_analysis,
    )
    const canonicalMedia = normalizeMediaArray(shape.media, legacyImageAnalysis)

    const mergedMedia: SocialPostMediaEntry[] = []
    const indexByKey = new Map<string, number>()

    for (const entry of [
        ...canonicalMedia,
        ...buildLegacyImageEntries(shape.media_urls, legacyImageAnalysis),
        ...buildLegacyVideoEntries(shape.videos, legacyImageAnalysis),
    ]) {
        const key = getMediaKey(entry)
        if (key && indexByKey.has(key)) {
            const existingIndex = indexByKey.get(key)
            if (existingIndex == null) {
                continue
            }

            const existing = mergedMedia[existingIndex]
            if (existing?.type === 'image' && entry.type === 'image') {
                mergedMedia[existingIndex] = mergeImageEntries(existing, entry)
            }
            continue
        }

        if (key) {
            indexByKey.set(key, mergedMedia.length)
        }
        mergedMedia.push(entry)
    }

    return mergedMedia
}

export function extractRedditImageMediaEntries(
    media: RedditContentEntity['media'] | unknown,
): ImageMediaEntry[] {
    return (normalizeRedditMediaEntries({ media }) ?? []).filter(
        (entry): entry is ImageMediaEntry => entry.type === 'image',
    )
}

export function extractRedditVideoMediaEntries(
    media: RedditContentEntity['media'] | unknown,
): VideoMediaEntry[] {
    return (normalizeRedditMediaEntries({ media }) ?? []).filter(
        (entry): entry is VideoMediaEntry => entry.type === 'video',
    )
}
