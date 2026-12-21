import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { MediaTranscriptionResponse } from '../../media-transcription/services'
import type {
    TranscriptSegment,
    YoutubeVideoInfo,
} from '@app/common/features/youtube/types'
import type { YoutubeChannelInfo } from '../services'

const TEST_DIR = __dirname

export const YOUTUBE_VIDEO_INFO_FIXTURE_PATH = resolve(
    TEST_DIR,
    'youtube-video-info-jM-b5-uD6jU-response.json',
)
export const YOUTUBE_AUDIO_FALLBACK_FIXTURE_PATH = resolve(
    TEST_DIR,
    'youtube-audio-fallback-jM-b5-uD6jU.cloudflare-transcription.json',
)
export const YOUTUBE_TWEET_REFERENCE_VIDEO_INFO_FIXTURE_PATH = resolve(
    TEST_DIR,
    'youtube-video-info-DIa0MYJzM5I-response.json',
)
export const YOUTUBE_TWEET_REFERENCE_TRANSCRIPT_FIXTURE_PATH = resolve(
    TEST_DIR,
    'youtube-transcript-DIa0MYJzM5I-response.json',
)
export const YOUTUBE_TWEET_REFERENCE_VIDEO_ID = 'DIa0MYJzM5I'
export const YOUTUBE_MENTION_REFERENCE_VIDEO_INFO_FIXTURE_PATH = resolve(
    TEST_DIR,
    'youtube-video-info-bkkwlEK6_hQ-response.json',
)
export const YOUTUBE_MENTION_REFERENCE_TRANSCRIPT_FIXTURE_PATH = resolve(
    TEST_DIR,
    'youtube-transcript-bkkwlEK6_hQ-response.json',
)
export const YOUTUBE_MENTION_REFERENCE_VIDEO_ID = 'bkkwlEK6_hQ'
export const YOUTUBE_CHANNEL_ABOUT_FIXTURE_PATH = resolve(
    TEST_DIR,
    'youtube-channel-about-UCCKpicnIwBP3VPxBAZWDeNA-response.json',
)

type YoutubeVideoInfoImage = {
    url?: string
    width?: number
    height?: number
}

type YoutubeVideoInfoFormat = {
    itag?: number
    url?: string
    mimeType?: string
    bitrate?: number | string
    width?: number | string
    height?: number | string
}

export type RecordedYoutubeVideoInfoResponse = {
    id: string
    thumbnail?: YoutubeVideoInfoImage[]
    formats?: YoutubeVideoInfoFormat[]
    adaptiveFormats?: YoutubeVideoInfoFormat[]
}

export type RecordedYoutubeCloudflareFallbackFailure = {
    error: string
    requestId?: string
}

type RecordedYoutubeTranscriptSegment = {
    text?: unknown
    startMs?: unknown
    endMs?: unknown
    start?: unknown
    offset?: unknown
    duration?: unknown
}

type RecordedYoutubeTranscriptResponse = {
    id?: unknown
    transcript?: unknown
}

type RecordedYoutubeChannelImage = {
    url?: unknown
    width?: unknown
    height?: unknown
}

type RecordedYoutubeChannelAboutResponse = {
    channelId?: unknown
    title?: unknown
    description?: unknown
    channelHandle?: unknown
    avatar?: unknown
    banner?: unknown
}

function isRecordedSuccessResponse(
    value: unknown,
): value is MediaTranscriptionResponse {
    if (!value || typeof value !== 'object') {
        return false
    }

    const candidate = value as MediaTranscriptionResponse

    return (
        typeof candidate.text === 'string' ||
        Array.isArray(candidate.segments) ||
        typeof candidate.transcription_info?.language === 'string'
    )
}

export type LoadedYoutubeVideoInfoFixture = {
    rawBody: RecordedYoutubeVideoInfoResponse
    videoId: string
    expectedThumbnailUrl?: string
    expectedVideoUrl?: string
    expectedAudioUrl?: string
}

export type LoadedYoutubeTweetReferenceFixture = {
    videoId: string
    rawVideoInfoBody: RecordedYoutubeVideoInfoResponse
    rawTranscriptBody: RecordedYoutubeTranscriptResponse
    videoInfo: YoutubeVideoInfo
    transcriptSegments: TranscriptSegment[]
}

function ensureFixtureExists(path: string, label: string): void {
    if (!existsSync(path)) {
        throw new Error(`${label} fixture is missing`)
    }
}

function normalizeMimeType(value: unknown): string {
    return typeof value === 'string'
        ? (value.split(';')[0]?.trim().toLowerCase() ?? '')
        : ''
}

function toFiniteNumber(value: unknown): number {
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

function isNonEmptyUrl(value: unknown): value is string {
    return typeof value === 'string' && value.trim().length > 0
}

function normalizeRecordedYoutubeChannelImages(
    value: unknown,
): Array<{ url: string; width?: number; height?: number }> {
    if (!Array.isArray(value)) {
        return []
    }

    return value
        .map((entry) => {
            if (!entry || typeof entry !== 'object') {
                return null
            }
            const candidate = entry as RecordedYoutubeChannelImage
            if (!isNonEmptyUrl(candidate.url)) {
                return null
            }

            const width = toFiniteNumber(candidate.width)
            const height = toFiniteNumber(candidate.height)

            return {
                url: candidate.url.trim(),
                ...(width > 0 ? { width } : {}),
                ...(height > 0 ? { height } : {}),
            }
        })
        .filter(
            (
                entry,
            ): entry is { url: string; width?: number; height?: number } =>
                entry != null,
        )
}

function pickLargestThumbnail(
    thumbnails: YoutubeVideoInfoImage[] | undefined,
): string | undefined {
    return [...(thumbnails ?? [])]
        .filter((image) => isNonEmptyUrl(image.url))
        .sort((a, b) => {
            const widthDiff = toFiniteNumber(b.width) - toFiniteNumber(a.width)
            if (widthDiff !== 0) {
                return widthDiff
            }

            return toFiniteNumber(b.height) - toFiniteNumber(a.height)
        })[0]
        ?.url?.trim()
}

function getCombinedFormats(
    fixture: RecordedYoutubeVideoInfoResponse,
): YoutubeVideoInfoFormat[] {
    return [
        ...(Array.isArray(fixture.formats) ? fixture.formats : []),
        ...(Array.isArray(fixture.adaptiveFormats)
            ? fixture.adaptiveFormats
            : []),
    ]
}

function pickBestVideoUrl(
    formats: YoutubeVideoInfoFormat[],
): string | undefined {
    return [...formats]
        .filter(
            (format) =>
                normalizeMimeType(format.mimeType) === 'video/mp4' &&
                isNonEmptyUrl(format.url),
        )
        .sort((a, b) => {
            const heightDiff =
                toFiniteNumber(b.height) - toFiniteNumber(a.height)
            if (heightDiff !== 0) {
                return heightDiff
            }

            const widthDiff = toFiniteNumber(b.width) - toFiniteNumber(a.width)
            if (widthDiff !== 0) {
                return widthDiff
            }

            return toFiniteNumber(b.bitrate) - toFiniteNumber(a.bitrate)
        })[0]
        ?.url?.trim()
}

function pickBestAudioUrl(
    formats: YoutubeVideoInfoFormat[],
): string | undefined {
    return [...formats]
        .filter(
            (format) =>
                normalizeMimeType(format.mimeType).startsWith('audio/') &&
                isNonEmptyUrl(format.url),
        )
        .sort(
            (a, b) => toFiniteNumber(b.bitrate) - toFiniteNumber(a.bitrate),
        )[0]
        ?.url?.trim()
}

function mapRecordedYoutubeTranscriptSegment(
    segment: RecordedYoutubeTranscriptSegment,
): TranscriptSegment | null {
    const text = typeof segment.text === 'string' ? segment.text.trim() : ''
    if (!text.length) {
        return null
    }

    const startMs = toFiniteNumber(segment.startMs)
    const endMs = toFiniteNumber(segment.endMs)
    const startCandidate =
        startMs > 0
            ? startMs / 1000
            : toFiniteNumber(segment.start ?? segment.offset)
    const durationCandidate =
        endMs > startMs && startMs > 0
            ? (endMs - startMs) / 1000
            : toFiniteNumber(segment.duration)
    const start = Number.isFinite(startCandidate) ? startCandidate : 0
    const duration = Number.isFinite(durationCandidate)
        ? Math.max(0, durationCandidate)
        : 0

    return {
        text,
        start,
        offset: start,
        duration,
    }
}

export function loadYoutubeVideoInfoFixture(): LoadedYoutubeVideoInfoFixture {
    ensureFixtureExists(YOUTUBE_VIDEO_INFO_FIXTURE_PATH, 'YouTube video info')

    const rawBody = JSON.parse(
        readFileSync(YOUTUBE_VIDEO_INFO_FIXTURE_PATH, 'utf8'),
    ) as RecordedYoutubeVideoInfoResponse
    const candidateFormats = getCombinedFormats(rawBody)

    return {
        rawBody,
        videoId: rawBody.id,
        expectedThumbnailUrl: pickLargestThumbnail(rawBody.thumbnail),
        expectedVideoUrl: pickBestVideoUrl(candidateFormats),
        expectedAudioUrl: pickBestAudioUrl(candidateFormats),
    }
}

export function loadYoutubeTweetReferenceFixture(): LoadedYoutubeTweetReferenceFixture {
    ensureFixtureExists(
        YOUTUBE_TWEET_REFERENCE_VIDEO_INFO_FIXTURE_PATH,
        'YouTube tweet reference video info',
    )
    ensureFixtureExists(
        YOUTUBE_TWEET_REFERENCE_TRANSCRIPT_FIXTURE_PATH,
        'YouTube tweet reference transcript',
    )

    const rawVideoInfoBody = JSON.parse(
        readFileSync(YOUTUBE_TWEET_REFERENCE_VIDEO_INFO_FIXTURE_PATH, 'utf8'),
    ) as RecordedYoutubeVideoInfoResponse
    const rawTranscriptBody = JSON.parse(
        readFileSync(YOUTUBE_TWEET_REFERENCE_TRANSCRIPT_FIXTURE_PATH, 'utf8'),
    ) as RecordedYoutubeTranscriptResponse

    const candidateFormats = getCombinedFormats(rawVideoInfoBody)
    const transcriptItems = Array.isArray(rawTranscriptBody.transcript)
        ? rawTranscriptBody.transcript
        : []
    const transcriptSegments = transcriptItems
        .map((segment) =>
            mapRecordedYoutubeTranscriptSegment(
                segment as RecordedYoutubeTranscriptSegment,
            ),
        )
        .filter((segment): segment is TranscriptSegment => segment != null)

    if (!transcriptSegments.length) {
        throw new Error('YouTube tweet reference transcript fixture is empty')
    }

    return {
        videoId:
            typeof rawVideoInfoBody.id === 'string' &&
            rawVideoInfoBody.id.trim().length > 0
                ? rawVideoInfoBody.id.trim()
                : YOUTUBE_TWEET_REFERENCE_VIDEO_ID,
        rawVideoInfoBody,
        rawTranscriptBody,
        videoInfo: {
            id: rawVideoInfoBody.id,
            title:
                typeof (rawVideoInfoBody as Record<string, unknown>).title ===
                'string'
                    ? ((rawVideoInfoBody as Record<string, unknown>)
                          .title as string)
                    : '',
            length_seconds:
                typeof (rawVideoInfoBody as Record<string, unknown>)
                    .lengthSeconds === 'string'
                    ? ((rawVideoInfoBody as Record<string, unknown>)
                          .lengthSeconds as string)
                    : String(
                          (rawVideoInfoBody as Record<string, unknown>)
                              .lengthSeconds ?? '',
                      ),
            channel_title:
                typeof (rawVideoInfoBody as Record<string, unknown>)
                    .channelTitle === 'string'
                    ? ((rawVideoInfoBody as Record<string, unknown>)
                          .channelTitle as string)
                    : '',
            channel_id:
                typeof (rawVideoInfoBody as Record<string, unknown>)
                    .channelId === 'string'
                    ? ((rawVideoInfoBody as Record<string, unknown>)
                          .channelId as string)
                    : '',
            description:
                typeof (rawVideoInfoBody as Record<string, unknown>)
                    .description === 'string'
                    ? ((rawVideoInfoBody as Record<string, unknown>)
                          .description as string)
                    : '',
            publish_date:
                typeof (rawVideoInfoBody as Record<string, unknown>)
                    .publishDate === 'string'
                    ? ((rawVideoInfoBody as Record<string, unknown>)
                          .publishDate as string)
                    : '',
            thumbnail_url: pickLargestThumbnail(rawVideoInfoBody.thumbnail),
            video_url: pickBestVideoUrl(candidateFormats),
            audio_url: pickBestAudioUrl(candidateFormats),
        },
        transcriptSegments,
    }
}

export function loadYoutubeMentionReferenceFixture(): LoadedYoutubeTweetReferenceFixture {
    const hasVideoInfoFixture = existsSync(
        YOUTUBE_MENTION_REFERENCE_VIDEO_INFO_FIXTURE_PATH,
    )
    const hasTranscriptFixture = existsSync(
        YOUTUBE_MENTION_REFERENCE_TRANSCRIPT_FIXTURE_PATH,
    )
    const rawVideoInfoBody = hasVideoInfoFixture
        ? (JSON.parse(
              readFileSync(
                  YOUTUBE_MENTION_REFERENCE_VIDEO_INFO_FIXTURE_PATH,
                  'utf8',
              ),
          ) as RecordedYoutubeVideoInfoResponse)
        : ({
              id: YOUTUBE_MENTION_REFERENCE_VIDEO_ID,
              title: 'Synthetic mention reference video',
              lengthSeconds: '120',
              channelTitle: 'Synthetic Fixture Channel',
              channelId: 'synthetic-fixture-channel',
              description:
                  'Synthetic YouTube mention reference fixture used when fixture files are unavailable.',
              publishDate: '2024-01-01',
              thumbnail: [
                  {
                      url: `https://i.ytimg.com/vi/${YOUTUBE_MENTION_REFERENCE_VIDEO_ID}/maxresdefault.jpg`,
                      width: 1280,
                      height: 720,
                  },
              ],
              adaptiveFormats: [
                  {
                      itag: 22,
                      mimeType: 'video/mp4',
                      url: `https://example.com/video/${YOUTUBE_MENTION_REFERENCE_VIDEO_ID}.mp4`,
                      bitrate: 1_500_000,
                      width: 1280,
                      height: 720,
                  },
                  {
                      itag: 140,
                      mimeType: 'audio/mp4',
                      url: `https://example.com/audio/${YOUTUBE_MENTION_REFERENCE_VIDEO_ID}.m4a`,
                      bitrate: 128_000,
                  },
              ],
          } as RecordedYoutubeVideoInfoResponse)
    const rawTranscriptBody = hasTranscriptFixture
        ? (JSON.parse(
              readFileSync(
                  YOUTUBE_MENTION_REFERENCE_TRANSCRIPT_FIXTURE_PATH,
                  'utf8',
              ),
          ) as RecordedYoutubeTranscriptResponse)
        : ({
              id: YOUTUBE_MENTION_REFERENCE_VIDEO_ID,
              transcript: [
                  {
                      text: 'This is a synthetic transcript segment.',
                      start: 0,
                      duration: 6,
                  },
                  {
                      text: 'It keeps mention reference tests deterministic.',
                      start: 6,
                      duration: 6,
                  },
              ],
          } as RecordedYoutubeTranscriptResponse)

    const candidateFormats = getCombinedFormats(rawVideoInfoBody)
    const transcriptItems = Array.isArray(rawTranscriptBody.transcript)
        ? rawTranscriptBody.transcript
        : []
    const transcriptSegments = transcriptItems
        .map((segment) =>
            mapRecordedYoutubeTranscriptSegment(
                segment as RecordedYoutubeTranscriptSegment,
            ),
        )
        .filter((segment): segment is TranscriptSegment => segment != null)

    if (!transcriptSegments.length) {
        throw new Error('YouTube mention reference transcript fixture is empty')
    }

    return {
        videoId:
            typeof rawVideoInfoBody.id === 'string' &&
            rawVideoInfoBody.id.trim().length > 0
                ? rawVideoInfoBody.id.trim()
                : YOUTUBE_MENTION_REFERENCE_VIDEO_ID,
        rawVideoInfoBody,
        rawTranscriptBody,
        videoInfo: {
            id: rawVideoInfoBody.id,
            title:
                typeof (rawVideoInfoBody as Record<string, unknown>).title ===
                'string'
                    ? ((rawVideoInfoBody as Record<string, unknown>)
                          .title as string)
                    : '',
            length_seconds:
                typeof (rawVideoInfoBody as Record<string, unknown>)
                    .lengthSeconds === 'string'
                    ? ((rawVideoInfoBody as Record<string, unknown>)
                          .lengthSeconds as string)
                    : String(
                          (rawVideoInfoBody as Record<string, unknown>)
                              .lengthSeconds ?? '',
                      ),
            channel_title:
                typeof (rawVideoInfoBody as Record<string, unknown>)
                    .channelTitle === 'string'
                    ? ((rawVideoInfoBody as Record<string, unknown>)
                          .channelTitle as string)
                    : '',
            channel_id:
                typeof (rawVideoInfoBody as Record<string, unknown>)
                    .channelId === 'string'
                    ? ((rawVideoInfoBody as Record<string, unknown>)
                          .channelId as string)
                    : '',
            description:
                typeof (rawVideoInfoBody as Record<string, unknown>)
                    .description === 'string'
                    ? ((rawVideoInfoBody as Record<string, unknown>)
                          .description as string)
                    : '',
            publish_date:
                typeof (rawVideoInfoBody as Record<string, unknown>)
                    .publishDate === 'string'
                    ? ((rawVideoInfoBody as Record<string, unknown>)
                          .publishDate as string)
                    : '',
            thumbnail_url: pickLargestThumbnail(rawVideoInfoBody.thumbnail),
            video_url: pickBestVideoUrl(candidateFormats),
            audio_url: pickBestAudioUrl(candidateFormats),
        },
        transcriptSegments,
    }
}

export function loadYoutubeChannelAboutFixture(): {
    rawBody: RecordedYoutubeChannelAboutResponse
    channelInfo: YoutubeChannelInfo
} {
    ensureFixtureExists(
        YOUTUBE_CHANNEL_ABOUT_FIXTURE_PATH,
        'YouTube channel about',
    )

    const rawBody = JSON.parse(
        readFileSync(YOUTUBE_CHANNEL_ABOUT_FIXTURE_PATH, 'utf8'),
    ) as RecordedYoutubeChannelAboutResponse
    const channelId =
        typeof rawBody.channelId === 'string' ? rawBody.channelId.trim() : ''

    if (!channelId) {
        throw new Error('YouTube channel about fixture is missing channelId')
    }

    const avatar = normalizeRecordedYoutubeChannelImages(rawBody.avatar)
    const banner = normalizeRecordedYoutubeChannelImages(rawBody.banner)

    return {
        rawBody,
        channelInfo: {
            id: channelId,
            title:
                typeof rawBody.title === 'string' ? rawBody.title.trim() : '',
            description:
                typeof rawBody.description === 'string'
                    ? rawBody.description.trim()
                    : '',
            channelHandle:
                typeof rawBody.channelHandle === 'string'
                    ? rawBody.channelHandle.trim()
                    : undefined,
            avatarUrl: pickLargestThumbnail(avatar),
            avatar,
            banner,
        },
    }
}

export function loadYoutubeCloudflareFallbackFailureFixture(): RecordedYoutubeCloudflareFallbackFailure {
    ensureFixtureExists(
        YOUTUBE_AUDIO_FALLBACK_FIXTURE_PATH,
        'YouTube Cloudflare fallback',
    )

    return JSON.parse(
        readFileSync(YOUTUBE_AUDIO_FALLBACK_FIXTURE_PATH, 'utf8'),
    ) as RecordedYoutubeCloudflareFallbackFailure
}

export function createYoutubeCloudflareFallbackProviderError(): MediaTranscriptionResponse {
    return {
        provider_error: {
            message: 'Source media fetch failed (status 403)',
            code: 'SOURCE_FETCH_FAILED',
            status: 403,
        },
    }
}

export function createYoutubeCloudflareFallbackSuccessFixture(): MediaTranscriptionResponse {
    if (existsSync(YOUTUBE_AUDIO_FALLBACK_FIXTURE_PATH)) {
        const parsed = JSON.parse(
            readFileSync(YOUTUBE_AUDIO_FALLBACK_FIXTURE_PATH, 'utf8'),
        ) as unknown

        if (isRecordedSuccessResponse(parsed)) {
            return parsed
        }
    }

    return {
        text: 'How dangerous is nuclear waste and what are we doing with it?',
        segments: [
            {
                start: 0,
                end: 4.2,
                text: 'How dangerous is nuclear waste?',
            },
            {
                start: 4.2,
                end: 8.7,
                text: 'What are we doing with it today?',
            },
            {
                start: 8.7,
                end: 13.1,
                text: 'This fallback transcript came from Cloudflare audio transcription.',
            },
        ],
        transcription_info: {
            language: 'en',
        },
    }
}
