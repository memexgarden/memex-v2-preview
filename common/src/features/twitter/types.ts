import type { TweetContentEntity } from '@app/common/features/page-interactions/types'
import {
    extractTwitterBroadcastUrls,
    getTwitterBroadcastId,
} from './utils/broadcasts'
import {
    buildLegacyTwitterImageMediaEntries,
    buildLegacyTwitterVideoMediaEntries,
    getTwitterMediaKey,
    normalizeTwitterImageAnalysis,
    normalizeTwitterMediaFromArray,
} from './utils/media-normalizers'

export type LegacyImageAnalysis = Record<string, { description: string }>
export type LegacyTwitterMediaShape = {
    text?: unknown
    media?: unknown
    images?: unknown
    videos?: unknown
    image_analysis?: unknown
}

export function normalizeTwitterMediaEntries(
    value: LegacyTwitterMediaShape | unknown,
): TweetContentEntity['media'] {
    if (Array.isArray(value)) {
        return normalizeTwitterMediaFromArray(value, {})
    }

    const shape =
        value && typeof value === 'object' && !Array.isArray(value)
            ? (value as LegacyTwitterMediaShape)
            : {}
    const legacyImageAnalysis = normalizeTwitterImageAnalysis(
        shape.image_analysis,
    )

    const combinedMedia = [
        ...normalizeTwitterMediaFromArray(shape.media, legacyImageAnalysis),
        ...buildLegacyTwitterImageMediaEntries(
            shape.images,
            legacyImageAnalysis,
        ),
        ...buildLegacyTwitterVideoMediaEntries(shape.videos),
    ]

    // Broadcast cards are links rather than attached media in X's tweet payload.
    for (const url of extractTwitterBroadcastUrls(shape.text)) {
        if (
            !combinedMedia.some(
                (entry) =>
                    entry.type === 'video' &&
                    getTwitterBroadcastId(entry.original_url) ===
                        getTwitterBroadcastId(url),
            )
        ) {
            combinedMedia.push({ type: 'video', original_url: url })
        }
    }

    const dedupedMedia: TweetContentEntity['media'] = []
    const seenKeys = new Set<string>()

    for (const entry of combinedMedia) {
        const key = getTwitterMediaKey(entry)
        if (key && seenKeys.has(key)) {
            continue
        }
        if (key) {
            seenKeys.add(key)
        }
        dedupedMedia.push(entry)
    }

    return dedupedMedia
}
