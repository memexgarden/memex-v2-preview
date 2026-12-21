import type {
    ImageMediaEntry,
    TweetYoutubeMediaEntry,
    VideoMediaEntry,
} from '@app/common/features/page-interactions/types'
import {
    normalizeTwitterMediaEntries,
    type LegacyImageAnalysis,
    type LegacyTwitterMediaShape,
} from '../types'
import { isNonEmptyString, isTwitterTranscriptMap } from './media-normalizers'

export { normalizeTwitterMediaEntries } from '../types'

export function extractTwitterImageMediaEntries(
    value: LegacyTwitterMediaShape | unknown,
): ImageMediaEntry[] {
    return normalizeTwitterMediaEntries(value).filter(
        (entry): entry is ImageMediaEntry => entry.type === 'image',
    )
}

export function extractTwitterVideoThumbnailEntries(
    value: LegacyTwitterMediaShape | unknown,
): ImageMediaEntry[] {
    return normalizeTwitterMediaEntries(value)
        .flatMap((entry) =>
            entry.type === 'video' && entry.thumbnail ? [entry.thumbnail] : [],
        )
        .filter((entry): entry is ImageMediaEntry => entry != null)
}

export function extractTwitterVideoMediaEntries(
    value: LegacyTwitterMediaShape | unknown,
): VideoMediaEntry[] {
    return normalizeTwitterMediaEntries(value).filter(
        (entry): entry is VideoMediaEntry => entry.type === 'video',
    )
}

export function extractTwitterYoutubeMediaEntries(
    value: LegacyTwitterMediaShape | unknown,
): TweetYoutubeMediaEntry[] {
    return normalizeTwitterMediaEntries(value).filter(
        (entry): entry is TweetYoutubeMediaEntry => entry.type === 'youtube',
    )
}

export function hasResolvedTwitterVideoTranscript(
    value: Pick<VideoMediaEntry, 'transcript'> | unknown,
): boolean {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return false
    }

    return isTwitterTranscriptMap(
        (value as Pick<VideoMediaEntry, 'transcript'>).transcript,
    )
}

export function extractTwitterImageAnalysisMap(
    value: LegacyTwitterMediaShape | unknown,
): LegacyImageAnalysis {
    const imageEntries = [
        ...extractTwitterImageMediaEntries(value),
        ...extractTwitterVideoThumbnailEntries(value),
    ]
    const descriptionsByKey: LegacyImageAnalysis = {}

    for (const entry of imageEntries) {
        if (!isNonEmptyString(entry.description)) {
            continue
        }

        const key = entry.asset_id ?? entry.original_url
        if (!key) {
            continue
        }

        descriptionsByKey[key] = {
            description: entry.description.trim(),
        }
    }

    return descriptionsByKey
}
