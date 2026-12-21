import type {
    ImageMediaEntry,
    StructuredVideoSummary,
    StructuredVideoChapters,
    VideoMediaEntry,
    YoutubeVideoLikeContentEntity,
} from '../../page-interactions/types'
import {
    normalizeStructuredVideoSummaryMap,
    normalizeStructuredVideoChapterMap,
    selectPreferredStructuredVideoSummaryData,
    selectStructuredVideoChaptersData,
} from '@app/common/utils/video-summary-data'
import {
    normalizeLocalizedSummaryMap,
    normalizeLocalizedTranscriptMap,
    selectPreferredLocalizedValue,
    selectPreferredLocalizedTranscriptValue,
} from './localized-metadata'

export function extractPrimaryYoutubeVideoEntry(
    entity: Partial<YoutubeVideoLikeContentEntity> | null | undefined,
): VideoMediaEntry | null {
    if (!Array.isArray(entity?.media)) {
        return null
    }

    return (
        entity.media.find(
            (entry): entry is VideoMediaEntry => entry.type === 'video',
        ) ?? null
    )
}

export function getYoutubePrimaryThumbnail(
    entity: Partial<YoutubeVideoLikeContentEntity> | null | undefined,
): ImageMediaEntry | undefined {
    return extractPrimaryYoutubeVideoEntry(entity)?.thumbnail
}

export function getYoutubePrimaryThumbnailUrl(
    entity: Partial<YoutubeVideoLikeContentEntity> | null | undefined,
): string | undefined {
    return getYoutubePrimaryThumbnail(entity)?.original_url?.trim() || undefined
}

export function getYoutubePrimaryTranscriptMap(
    entity: Partial<YoutubeVideoLikeContentEntity> | null | undefined,
): VideoMediaEntry['transcript'] {
    const transcript = extractPrimaryYoutubeVideoEntry(entity)?.transcript
    const normalizedTranscript = normalizeLocalizedTranscriptMap(transcript, {
        defaultLanguage: 'en',
    })

    return Object.keys(normalizedTranscript).length > 0
        ? normalizedTranscript
        : undefined
}

export function getYoutubePrimarySummaryMap(
    entity: Partial<YoutubeVideoLikeContentEntity> | null | undefined,
): VideoMediaEntry['summary'] {
    const summary = extractPrimaryYoutubeVideoEntry(entity)?.summary
    const normalizedSummary = normalizeLocalizedSummaryMap(summary, {
        defaultLanguage: 'en',
    })

    return Object.keys(normalizedSummary).length > 0
        ? normalizedSummary
        : undefined
}

export function getYoutubePrimaryStructuredSummaryDataMap(
    entity: Partial<YoutubeVideoLikeContentEntity> | null | undefined,
): VideoMediaEntry['summary_data'] {
    const summaryData = extractPrimaryYoutubeVideoEntry(entity)?.summary_data
    const normalizedSummaryData = normalizeStructuredVideoSummaryMap(
        summaryData,
        {
            defaultLanguage: 'en',
        },
    )

    return Object.keys(normalizedSummaryData).length > 0
        ? normalizedSummaryData
        : undefined
}

export function getYoutubePrimaryStructuredChapterDataMap(
    entity: Partial<YoutubeVideoLikeContentEntity> | null | undefined,
): VideoMediaEntry['chapter_data'] {
    const chapterData = extractPrimaryYoutubeVideoEntry(entity)?.chapter_data
    const normalizedChapterData = normalizeStructuredVideoChapterMap(
        chapterData,
        {
            defaultLanguage: 'en',
        },
    )

    return Object.keys(normalizedChapterData).length > 0
        ? normalizedChapterData
        : undefined
}

export function getYoutubePreferredTranscript(
    entity: Partial<YoutubeVideoLikeContentEntity> | null | undefined,
    language: string = 'en',
) {
    return selectPreferredLocalizedTranscriptValue(
        normalizeLocalizedTranscriptMap(
            extractPrimaryYoutubeVideoEntry(entity)?.transcript,
            {
                defaultLanguage: language,
            },
        ),
        language,
    )
}

export function getYoutubePreferredSummary(
    entity: Partial<YoutubeVideoLikeContentEntity> | null | undefined,
    language: string = 'en',
) {
    return selectPreferredLocalizedValue(
        normalizeLocalizedSummaryMap(
            extractPrimaryYoutubeVideoEntry(entity)?.summary,
            {
                defaultLanguage: language,
            },
        ),
        language,
    )
}

export function getYoutubePreferredStructuredSummaryData(
    entity: Partial<YoutubeVideoLikeContentEntity> | null | undefined,
    language: string = 'en',
): { language: string; value: StructuredVideoSummary } | null {
    return selectPreferredStructuredVideoSummaryData(
        extractPrimaryYoutubeVideoEntry(entity)?.summary_data,
        language,
    )
}

export function getYoutubeStructuredChaptersData(
    entity: Partial<YoutubeVideoLikeContentEntity> | null | undefined,
    language: string = 'en',
): { language: string; value: StructuredVideoChapters } | null {
    return selectStructuredVideoChaptersData(
        extractPrimaryYoutubeVideoEntry(entity)?.chapter_data,
        language,
    )
}

export function updatePrimaryYoutubeVideoEntry(
    entity: Partial<YoutubeVideoLikeContentEntity> | null | undefined,
    updater: (current: VideoMediaEntry | null) => VideoMediaEntry | null,
): YoutubeVideoLikeContentEntity['media'] | undefined {
    const currentMedia = Array.isArray(entity?.media) ? entity.media : []
    const primaryVideoIndex = currentMedia.findIndex(
        (entry) => entry.type === 'video',
    )
    const nextPrimaryVideo = updater(
        primaryVideoIndex >= 0
            ? (currentMedia[primaryVideoIndex] as VideoMediaEntry)
            : null,
    )

    if (!nextPrimaryVideo) {
        if (primaryVideoIndex < 0) {
            return currentMedia.length > 0 ? [...currentMedia] : undefined
        }

        const nextMedia = currentMedia.filter(
            (_entry, index) => index !== primaryVideoIndex,
        )
        return nextMedia.length > 0 ? nextMedia : undefined
    }

    if (primaryVideoIndex < 0) {
        return [nextPrimaryVideo, ...currentMedia]
    }

    return currentMedia.map((entry, index) =>
        index === primaryVideoIndex ? nextPrimaryVideo : entry,
    )
}
