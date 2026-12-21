import type {
    TranscriptSegment,
    YoutubeAudioStream,
    YoutubeVideoInfo,
} from '@app/common/features/youtube/types'
import { SocialContentProviderError } from './provider-config'
import {
    asRecord,
    asArray,
    asString,
    asNumber,
    firstValue,
    firstString,
    normalizeMediaEntries,
} from './payload-helpers'

/**
 * Excludes audio streams marked as dynamic range compressed. Prefers streams
 * without an `xtags` value, which indicate the original track. Within either
 * group, it picks the stream with the smallest reported size.
 */
export function normalizeYoutubeAudio(payload: unknown): YoutubeAudioStream {
    const source = asRecord(firstValue(payload, ['data.youtube', 'youtube']))
    const audioFormats = asArray(source?.adaptiveFormats).flatMap((value) => {
        const format = asRecord(value)
        const url = firstString(format, ['url'])
        if (
            !format ||
            !url ||
            !firstString(format, ['mimeType'])?.startsWith('audio/') ||
            format.isDrc === true
        ) {
            return []
        }
        return [
            {
                url,
                isOriginalTrack: firstString(format, ['xtags']) == null,
                size: asNumber(format.contentLength) ?? Infinity,
                durationMs: asNumber(format.approxDurationMs),
            },
        ]
    })
    const [audio] = audioFormats.sort(
        (left, right) =>
            Number(right.isOriginalTrack) - Number(left.isOriginalTrack) ||
            left.size - right.size,
    )
    if (!audio) {
        throw new SocialContentProviderError({
            code: 'not_found',
            message: 'The provider did not return an audio stream',
        })
    }
    const lengthSeconds = asNumber(source?.lengthSeconds)
    return {
        url: audio.url,
        durationSeconds:
            lengthSeconds ??
            (audio.durationMs == null ? null : audio.durationMs / 1000),
    }
}

export function normalizeTranscript(payload: unknown): TranscriptSegment[] {
    const segments = asArray(
        firstValue(payload, [
            'transcript.segments',
            'segments',
            'captions',
            'items',
            'transcript',
        ]),
    )
    const normalized = segments.flatMap((value): TranscriptSegment[] => {
        const segment = asRecord(value)
        if (!segment) {
            return []
        }
        const text = firstString(segment, ['text', 'caption', 'content'])
        if (!text) {
            return []
        }
        const startMilliseconds = asNumber(segment.start_ms)
        const start =
            (startMilliseconds == null
                ? asNumber(
                      firstValue(segment, [
                          'start',
                          'start_time',
                          'startTime',
                          'offset',
                      ]),
                  )
                : startMilliseconds / 1000) ?? 0
        const end = asNumber(
            firstValue(segment, ['end', 'end_time', 'endTime']),
        )
        const durationMilliseconds = asNumber(segment.duration_ms)
        const duration =
            (durationMilliseconds == null
                ? asNumber(
                      firstValue(segment, ['duration', 'duration_seconds']),
                  )
                : durationMilliseconds / 1000) ??
            (end == null ? 0 : Math.max(0, end - start))
        return [{ text, start, offset: start, duration }]
    })
    if (normalized.length === 0) {
        throw new SocialContentProviderError({
            code: 'not_found',
            message: 'The provider did not return a transcript',
        })
    }
    return normalized
}

export function normalizeYoutubeVideo(
    payload: unknown,
    fallbackId: string,
): YoutubeVideoInfo {
    const source =
        firstValue(payload, ['youtube', 'item', 'video', 'post']) ?? payload
    const duration = firstValue(source, [
        'length_seconds',
        'lengthSeconds',
        'duration_seconds',
        'content.duration_seconds',
        'content.durationSeconds',
        'duration',
        'ext.duration',
    ])
    const channel = asRecord(firstValue(source, ['channel', 'author']))
    const thumbnails = asArray(
        firstValue(source, ['thumbnails', 'thumbnail', 'images']),
    )
    const media = normalizeMediaEntries(source)
    const thumbnailMedia = media.find(
        (entry) =>
            firstString(entry, ['role'])?.toLowerCase() === 'thumbnail' ||
            firstString(entry, [
                'kind',
                'type',
                'media_type',
            ])?.toLowerCase() === 'image',
    )
    const videoMedia = media.find(
        (entry) =>
            firstString(entry, [
                'kind',
                'type',
                'media_type',
            ])?.toLowerCase() === 'video',
    )
    const audioMedia = media.find(
        (entry) =>
            firstString(entry, [
                'kind',
                'type',
                'media_type',
            ])?.toLowerCase() === 'audio',
    )
    const thumbnailUrl =
        firstString(source, [
            'thumbnail_url',
            'thumbnailUrl',
            'thumbnail.url',
            'content.thumbnail_url',
            'content.thumbnailUrl',
        ]) ??
        thumbnails
            .toReversed()
            .map((entry) => firstString(entry, ['url', 'src']))
            .find(Boolean) ??
        firstString(thumbnailMedia, ['url', 'src'])
    const videoUrl =
        firstString(source, ['video_url', 'videoUrl', 'media.video_url']) ??
        firstString(videoMedia, ['video_url', 'url', 'src'])
    const audioUrl =
        firstString(source, ['audio_url', 'audioUrl', 'media.audio_url']) ??
        firstString(audioMedia, ['audio_url', 'url', 'src'])

    return {
        id: firstString(source, ['id', 'video_id', 'videoId']) ?? fallbackId,
        title:
            firstString(source, ['title', 'name', 'text', 'content.text']) ??
            '',
        length_seconds: asString(duration) ?? '',
        channel_title:
            firstString(channel, [
                'name',
                'title',
                'username',
                'display_name',
                'displayName',
            ]) ??
            firstString(source, ['channel_title', 'channelTitle']) ??
            '',
        channel_id:
            firstString(channel, ['id', 'channel_id', 'channelId']) ??
            firstString(source, [
                'channel_id',
                'channelId',
                'ext.channel_id',
                'ext.channelId',
            ]) ??
            '',
        description:
            firstString(source, [
                'description',
                'summary',
                'ext.description',
            ]) ?? '',
        publish_date:
            firstString(source, [
                'publish_date',
                'published_at',
                'publishedAt',
                'upload_date',
                'timestamp',
            ]) ?? '',
        ...(thumbnailUrl ? { thumbnail_url: thumbnailUrl } : {}),
        ...(videoUrl ? { video_url: videoUrl } : {}),
        ...(audioUrl ? { audio_url: audioUrl } : {}),
    }
}
