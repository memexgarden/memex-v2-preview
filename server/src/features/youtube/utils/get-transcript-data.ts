import type {
    SocialPostMediaEntry,
    VideoMediaEntry,
    YoutubeContentEntity,
    YoutubeVideoLikeContentEntity,
} from '@app/common/features/page-interactions/types'
import type { TranscriptSegment as StoredTranscriptSegment } from '@app/common/features/transcript-display/types'
import type {
    TranscriptSegment as YoutubeTranscriptSegment,
    YoutubeVideoImage,
    YoutubeVideoInfo,
} from '@app/common/features/youtube/types'
import {
    extractPrimaryYoutubeVideoEntry,
    getYoutubePrimarySummaryMap,
    getYoutubePrimaryTranscriptMap,
    updatePrimaryYoutubeVideoEntry,
} from '@app/common/features/youtube/utils/media'
import {
    normalizeLocalizedTranscriptMap,
    normalizeLocalizedSummaryMap,
} from '@app/common/features/youtube/utils/localized-metadata'
import type { MediaTranscriptionResponse } from '../../media-transcription/services'
import { getGlobalImageAssetStoragePath } from '~/utils/image-url'
import { mapSharedContentIdDeterministicSync } from '@app/common/features/page-interactions/id-policy'
import { YOUTUBE_NO_SPEECH_TRANSCRIPT_TEXT } from '~/utils/youtube-transcript'

export function normalizeLanguage(language: string): string {
    const normalized = language.trim().toLowerCase()
    return normalized.length > 0 ? normalized : 'en'
}

export function normalizeNumericValue(value: unknown): number {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value
    }
    if (typeof value === 'string' && value.trim().length > 0) {
        const parsed = Number(value)
        if (Number.isFinite(parsed)) {
            return parsed
        }
    }
    return 0
}

export function normalizeNonEmptyString(value: unknown): string | undefined {
    if (typeof value !== 'string') {
        return undefined
    }

    const normalized = value.trim()
    return normalized.length > 0 ? normalized : undefined
}

export function getYoutubeThumbnailAssetId(
    contentEntityId: string | undefined,
): string | undefined {
    return normalizeNonEmptyString(contentEntityId)
}

export function getYoutubeThumbnailAssetPath(assetId: string): string {
    return getGlobalImageAssetStoragePath(assetId)
}

export function getPreferredString(
    ...values: Array<unknown>
): string | undefined {
    for (const value of values) {
        const normalized = normalizeNonEmptyString(value)
        if (normalized) {
            return normalized
        }
    }

    return undefined
}

export function getPreferredNumber(
    ...values: Array<unknown>
): number | undefined {
    for (const value of values) {
        if (typeof value === 'number' && Number.isFinite(value)) {
            return value
        }
        if (typeof value === 'string' && value.trim().length > 0) {
            const parsed = Number(value)
            if (Number.isFinite(parsed)) {
                return parsed
            }
        }
    }

    return undefined
}

function getPreferredPositiveNumber(
    ...values: Array<unknown>
): number | undefined {
    for (const value of values) {
        const parsed = getPreferredNumber(value)
        if (parsed != null && parsed > 0) {
            return parsed
        }
    }

    return undefined
}

export function getPreferredMediaEntries(
    ...values: Array<SocialPostMediaEntry[] | undefined>
): SocialPostMediaEntry[] | undefined {
    for (const value of values) {
        if (Array.isArray(value) && value.length > 0) {
            return value
        }
    }

    return undefined
}

export function withYoutubeTranscript(
    entity: Partial<YoutubeVideoLikeContentEntity> | null | undefined,
    transcript: VideoMediaEntry['transcript'] | undefined,
): YoutubeVideoLikeContentEntity['media'] | undefined {
    if (!transcript || Object.keys(transcript).length === 0) {
        return entity?.media
    }

    return updatePrimaryYoutubeVideoEntry(entity, (currentVideo) => ({
        type: 'video',
        ...currentVideo,
        transcript,
    }))
}

export function withYoutubeSummary(
    entity: Partial<YoutubeVideoLikeContentEntity> | null | undefined,
    summary: Record<string, string> | undefined,
): YoutubeVideoLikeContentEntity['media'] | undefined {
    if (!summary || Object.keys(summary).length === 0) {
        return entity?.media
    }

    return updatePrimaryYoutubeVideoEntry(entity, (currentVideo) => ({
        type: 'video',
        ...currentVideo,
        summary,
    }))
}

export { YOUTUBE_NO_SPEECH_TRANSCRIPT_TEXT }

function normalizeTranscriptLanguage(language?: string): string {
    const normalized = language?.trim().toLowerCase() ?? ''
    if (!normalized) {
        return 'en'
    }
    if (normalized === 'english') {
        return 'en'
    }
    return normalized
}

export function buildYoutubeMediaEntries(
    videoInfo: Pick<
        YoutubeVideoInfo,
        'video_url' | 'audio_url' | 'thumbnail_url' | 'length_seconds'
    >,
    options: {
        thumbnailAssetId?: string
        existingEntity?: Partial<YoutubeVideoLikeContentEntity>
    } = {},
): SocialPostMediaEntry[] | undefined {
    const thumbnailUrl = getPreferredString(videoInfo.thumbnail_url)
    const originalUrl = getPreferredString(videoInfo.video_url)
    const audioUrl = getPreferredString(videoInfo.audio_url)
    const duration = getPreferredPositiveNumber(
        videoInfo.length_seconds,
        extractPrimaryYoutubeVideoEntry(options.existingEntity)?.duration,
    )
    const existingThumbnailAssetId = normalizeNonEmptyString(
        extractPrimaryYoutubeVideoEntry(options.existingEntity)?.thumbnail
            ?.asset_id,
    )
    const existingThumbnailDescription = getPreferredString(
        extractPrimaryYoutubeVideoEntry(options.existingEntity)?.thumbnail
            ?.description,
    )

    if (!thumbnailUrl && !originalUrl && !audioUrl) {
        return undefined
    }

    return [
        {
            type: 'video',
            ...(originalUrl ? { original_url: originalUrl } : {}),
            ...(audioUrl ? { audio_url: audioUrl } : {}),
            ...(duration != null ? { duration } : {}),
            ...(thumbnailUrl
                ? {
                      thumbnail: {
                          type: 'image' as const,
                          ...(getPreferredString(
                              options.thumbnailAssetId,
                              existingThumbnailAssetId,
                          )
                              ? {
                                    asset_id: getPreferredString(
                                        options.thumbnailAssetId,
                                        existingThumbnailAssetId,
                                    ),
                                }
                              : {}),
                          original_url: thumbnailUrl,
                          ...(existingThumbnailDescription
                              ? {
                                    description: existingThumbnailDescription,
                                }
                              : {}),
                      },
                  }
                : {}),
        },
    ]
}

export function buildYoutubeNoSpeechTranscriptSegments(): Array<
    StoredTranscriptSegment & { start: number }
> {
    return [
        {
            text: YOUTUBE_NO_SPEECH_TRANSCRIPT_TEXT,
            start: 0,
            offset: 0,
            duration: 0,
        },
    ]
}

export function isYoutubeNoSpeechTranscript(
    transcript: StoredTranscriptSegment[] | null | undefined,
): boolean {
    if (!transcript || transcript.length !== 1) {
        return false
    }

    const [segment] = transcript
    return (
        segment.text.trim() === YOUTUBE_NO_SPEECH_TRANSCRIPT_TEXT &&
        normalizeNumericValue(segment.offset) === 0 &&
        normalizeNumericValue(segment.duration) === 0
    )
}

export function buildYoutubeFallbackSummary(params: {
    description?: string | null
    title?: string | null
}): string | undefined {
    return (
        getPreferredString(params.description, params.title) ??
        YOUTUBE_NO_SPEECH_TRANSCRIPT_TEXT
    )
}

export function mapYoutubeCloudflareTranscript(
    transcription: MediaTranscriptionResponse,
): VideoMediaEntry['transcript'] | undefined {
    const language = normalizeTranscriptLanguage(
        transcription.transcription_info?.language,
    )
    const segments =
        transcription.segments
            ?.map(
                (
                    segment,
                ): StoredTranscriptSegment & {
                    start: number
                } => ({
                    text: segment.text,
                    start: segment.start,
                    offset: segment.start,
                    duration: Math.max(0, segment.end - segment.start),
                    ...(segment.speakerId
                        ? { speakerId: segment.speakerId }
                        : {}),
                }),
            )
            .filter((segment) => segment.text.trim().length > 0) ?? []

    if (segments.length > 0) {
        return normalizeLocalizedTranscriptMap(
            { [language]: segments },
            { defaultLanguage: language },
        )
    }

    const text = transcription.text?.trim()
    if (!text) {
        return undefined
    }

    const textOnlySegment: StoredTranscriptSegment & { start: number } = {
        text,
        start: 0,
        offset: 0,
        duration: 0,
    }

    return {
        [language]: [textOnlySegment],
    }
}

export function normalizePublishedAt(publishDate?: string): number | undefined {
    if (!publishDate) {
        return undefined
    }

    const publishedAt = new Date(publishDate).getTime()
    return Number.isFinite(publishedAt) ? publishedAt : undefined
}

export function getYoutubeChannelAvatarAssetPath(channelId: string): string {
    const channelContentEntityId = mapSharedContentIdDeterministicSync({
        type: 'youtubeChannel',
        externalId: channelId,
    })

    return `avatars/youtube-channel/${channelContentEntityId}`
}

export function toStoredTranscriptSegments(
    transcript: YoutubeTranscriptSegment[],
): StoredTranscriptSegment[] {
    return transcript
        .map((segment) => ({
            text: segment.text,
            offset: normalizeNumericValue(segment.offset),
            duration: normalizeNumericValue(segment.duration),
            start: normalizeNumericValue(segment.start ?? segment.offset),
        }))
        .filter((segment) => segment.text.trim().length > 0)
}

export function normalizeStoredYoutubeEntity(
    entity: YoutubeContentEntity,
    language: string,
): YoutubeContentEntity {
    const transcript = getYoutubePrimaryTranscriptMap(entity)
    const summary = getYoutubePrimarySummaryMap(entity)

    return {
        ...entity,
        media: updatePrimaryYoutubeVideoEntry(entity, (currentVideo) => ({
            type: 'video',
            ...currentVideo,
            ...(transcript
                ? {
                      transcript: normalizeLocalizedTranscriptMap(transcript, {
                          defaultLanguage: language,
                      }),
                  }
                : {}),
            ...(summary
                ? {
                      summary: normalizeLocalizedSummaryMap(summary, {
                          defaultLanguage: language,
                      }),
                  }
                : {}),
        })),
    }
}

export function hasStoredYoutubeTranscript(
    entity: Partial<YoutubeVideoLikeContentEntity> | null | undefined,
): boolean {
    const transcript = normalizeLocalizedTranscriptMap(
        getYoutubePrimaryTranscriptMap(entity),
        {
            defaultLanguage: 'en',
        },
    )

    return Object.values(transcript).some(
        (segments) => Array.isArray(segments) && segments.length > 0,
    )
}

export function hasStoredYoutubeNoSpeechTranscript(
    entity: Partial<YoutubeVideoLikeContentEntity> | null | undefined,
): boolean {
    const transcript = normalizeLocalizedTranscriptMap(
        getYoutubePrimaryTranscriptMap(entity),
        {
            defaultLanguage: 'en',
        },
    )

    return Object.values(transcript).some(
        (segments) =>
            Array.isArray(segments) && isYoutubeNoSpeechTranscript(segments),
    )
}

export function hasStoredYoutubeSummary(
    entity: Partial<YoutubeVideoLikeContentEntity> | null | undefined,
): boolean {
    const summary = normalizeLocalizedSummaryMap(
        getYoutubePrimarySummaryMap(entity),
        {
            defaultLanguage: 'en',
        },
    )

    return Object.values(summary).some((value) => value.trim().length > 0)
}

export function hasYoutubeTranscriptKey(
    entity: Partial<YoutubeVideoLikeContentEntity> | null | undefined,
): boolean {
    const primaryVideo = extractPrimaryYoutubeVideoEntry(entity)
    return (
        primaryVideo != null &&
        Object.prototype.hasOwnProperty.call(primaryVideo, 'transcript')
    )
}

export function hasYoutubeSummaryKey(
    entity: Partial<YoutubeVideoLikeContentEntity> | null | undefined,
): boolean {
    const primaryVideo = extractPrimaryYoutubeVideoEntry(entity)
    return (
        primaryVideo != null &&
        Object.prototype.hasOwnProperty.call(primaryVideo, 'summary')
    )
}

export function needsYoutubePostProcessing(
    entity: Partial<YoutubeVideoLikeContentEntity> | null | undefined,
): boolean {
    return !hasYoutubeTranscriptKey(entity) || !hasYoutubeSummaryKey(entity)
}

function hasPlayableYoutubeMedia(
    entity: Partial<YoutubeVideoLikeContentEntity> | null | undefined,
): boolean {
    const primaryVideo = extractPrimaryYoutubeVideoEntry(entity)
    return Boolean(
        normalizeNonEmptyString(primaryVideo?.original_url) ||
        normalizeNonEmptyString(primaryVideo?.audio_url),
    )
}

export function hasCoreYoutubeMetadataForEnrichment(
    entity: Partial<YoutubeVideoLikeContentEntity>,
): boolean {
    return Boolean(
        normalizeNonEmptyString(entity.title) &&
        typeof entity.description === 'string' &&
        typeof entity.published_at === 'number' &&
        Number.isFinite(entity.published_at) &&
        normalizeNonEmptyString(entity.channel_id) &&
        normalizeNonEmptyString(entity.channel_title) &&
        hasPlayableYoutubeMedia(entity),
    )
}

export type YoutubeChannelInfoResult = {
    id?: string
    title?: string
    avatarUrl?: string
}

export function pickLargestYoutubeVideoImage(
    images: YoutubeVideoImage[] | undefined,
): YoutubeVideoImage | undefined {
    if (!Array.isArray(images) || images.length === 0) {
        return undefined
    }

    return [...images].sort((left, right) => {
        const widthDiff = (right.width ?? 0) - (left.width ?? 0)
        if (widthDiff !== 0) {
            return widthDiff
        }

        return (right.height ?? 0) - (left.height ?? 0)
    })[0]
}

export function getYoutubeAudioTranscriptionBilling(params: {
    userId?: string | null
    youtubeId: string
}) {
    return params.userId
        ? {
              userId: params.userId,
              action: 'youtube_audio_transcription',
              details: { youtubeId: params.youtubeId },
          }
        : null
}

export function getYoutubeVideoDurationMs(
    video: Pick<VideoMediaEntry, 'duration' | 'duration_ms'>,
): number | null {
    if (typeof video.duration_ms === 'number' && video.duration_ms > 0) {
        return video.duration_ms
    }
    return typeof video.duration === 'number' && video.duration > 0
        ? video.duration * 1000
        : null
}
