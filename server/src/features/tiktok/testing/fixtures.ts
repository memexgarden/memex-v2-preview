import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { MediaTranscriptionResponse } from '../../media-transcription/services'

const TEST_DIR = __dirname

export const RAW_FIXTURE_PATH = resolve(
    TEST_DIR,
    'post-detail-7603570874620382478.json',
)
export const ORIGIN_COVER_PATH = resolve(
    TEST_DIR,
    'post-detail-7603570874620382478.origin-cover.jpg',
)
export const AVATAR_PATH = resolve(
    TEST_DIR,
    'post-detail-7603570874620382478.avatar-medium.jpg',
)
export const SUBTITLE_PATH = resolve(
    TEST_DIR,
    'post-detail-7603570874620382478.subtitle-eng-us.vtt',
)
export const OPENROUTER_RECORDING_PATH = resolve(
    TEST_DIR,
    'post-detail-7603570874620382478.openrouter-recording.json',
)
export const TIKTOK_VIDEO_URL =
    'https://www.tiktok.com/@tjrobertson52/video/7603570874620382478'

export type RawTiktokFixture = {
    itemInfo: {
        itemStruct: {
            id: string
            desc: string
            originalUrl?: string
            shareUrl?: string
            author: {
                id: string
                uniqueId: string
                nickname: string
                signature: string
                avatarMedium?: string
            }
            music?: {
                id?: string
                title?: string
                playUrl?: string
                play_url?: string
            }
            video: {
                originCover: string
                playAddr?: string
                downloadAddr?: string
                bitrateInfo?: Array<{
                    Bitrate?: number | string
                    PlayAddr?: {
                        UrlList?: string[]
                    }
                }>
                zoomCover?: Record<string, string>
                subtitleInfos: Array<{
                    LanguageCodeName?: string
                    Url?: string
                    url?: string
                }>
            }
        }
    }
}

export type LoadedTiktokFixture = {
    rawPayload: RawTiktokFixture
    mockedPayload: RawTiktokFixture
    videoId: string
    authorId: string
    expectedMediaUrl: string
    expectedAudioUrl: string
    description: string
    originCoverBytes: Buffer
    avatarBytes: Buffer
    transcriptionResponse: MediaTranscriptionResponse
}

export type OpenRouterRecording = {
    imageAnalysis: {
        model: string
        content: string
        usage: {
            prompt_tokens: number
            completion_tokens: number
            total_tokens: number
            total_cost?: number
        } | null
    }
    embeddings: {
        model: string
        main: {
            input: string
            vector: number[]
        }
        summary: {
            input: string
            vector: number[]
        }
        chunks: Array<{
            input: string
            vector: number[]
        }>
        queryExamples?: Array<{
            query: string
            vector: number[]
        }>
    }
}

function toDataUrl(bytes: Buffer, mimeType: string): string {
    return `data:${mimeType};base64,${bytes.toString('base64')}`
}

function parseTimestamp(value: string): number | null {
    const match = value.trim().match(/^(?:(\d+):)?(\d{2}):(\d{2})\.(\d{3})$/)
    if (!match) {
        return null
    }

    const hours = Number(match[1] ?? 0)
    const minutes = Number(match[2])
    const seconds = Number(match[3])
    const milliseconds = Number(match[4])

    return hours * 3600 + minutes * 60 + seconds + milliseconds / 1000
}

function buildCloudflareTranscriptionFromVtt(
    vtt: string,
): MediaTranscriptionResponse {
    const segments = vtt
        .replace(/\r/g, '')
        .split(/\n{2,}/)
        .flatMap((block) => {
            const lines = block
                .split('\n')
                .map((line) => line.trim())
                .filter((line) => line.length > 0)

            if (!lines.length || lines[0] === 'WEBVTT') {
                return []
            }

            const timingLine = lines.find((line) => line.includes('-->'))
            if (!timingLine) {
                return []
            }

            const timingMatch = timingLine.match(/^([^\s]+)\s+-->\s+([^\s]+)/)
            if (!timingMatch) {
                return []
            }

            const start = parseTimestamp(timingMatch[1])
            const end = parseTimestamp(timingMatch[2])
            if (start == null || end == null || end < start) {
                return []
            }

            const timingIndex = lines.indexOf(timingLine)
            const text = lines
                .slice(timingIndex + 1)
                .join(' ')
                .trim()
            if (!text.length) {
                return []
            }

            return [{ start, end, text }]
        })

    return {
        text: segments
            .map((segment) => segment.text)
            .join(' ')
            .trim(),
        segments,
        transcription_info: {
            language: 'en',
        },
    }
}

export function loadTiktokFixture(): LoadedTiktokFixture {
    if (
        !existsSync(RAW_FIXTURE_PATH) ||
        !existsSync(ORIGIN_COVER_PATH) ||
        !existsSync(AVATAR_PATH) ||
        !existsSync(SUBTITLE_PATH)
    ) {
        throw new Error('TikTok test fixtures are missing')
    }

    const rawPayload = JSON.parse(
        readFileSync(RAW_FIXTURE_PATH, 'utf8'),
    ) as RawTiktokFixture
    const mockedPayload = structuredClone(rawPayload)
    const originCoverBytes = readFileSync(ORIGIN_COVER_PATH)
    const avatarBytes = readFileSync(AVATAR_PATH)
    const subtitleBytes = readFileSync(SUBTITLE_PATH)

    mockedPayload.itemInfo.itemStruct.video.originCover = toDataUrl(
        originCoverBytes,
        'image/jpeg',
    )
    mockedPayload.itemInfo.itemStruct.author.avatarMedium = toDataUrl(
        avatarBytes,
        'image/jpeg',
    )
    mockedPayload.itemInfo.itemStruct.originalUrl =
        'https://www.tiktok.com/@tjrobertson52/video/7603570874620382478'

    const englishSubtitle =
        mockedPayload.itemInfo.itemStruct.video.subtitleInfos.find(
            (subtitle) => subtitle.LanguageCodeName === 'eng-US',
        )
    if (!englishSubtitle) {
        throw new Error('Fixture missing eng-US subtitle')
    }

    const subtitleDataUrl = toDataUrl(subtitleBytes, 'text/vtt')
    englishSubtitle.Url = subtitleDataUrl
    englishSubtitle.url = subtitleDataUrl

    const videoId = rawPayload.itemInfo.itemStruct.id
    const authorId = rawPayload.itemInfo.itemStruct.author.id
    const expectedMediaUrl =
        rawPayload.itemInfo.itemStruct.video.bitrateInfo?.[2]?.PlayAddr
            ?.UrlList?.[0] ??
        rawPayload.itemInfo.itemStruct.video.playAddr ??
        rawPayload.itemInfo.itemStruct.video.downloadAddr
    const expectedAudioUrl =
        rawPayload.itemInfo.itemStruct.music?.playUrl ??
        rawPayload.itemInfo.itemStruct.music?.play_url
    const transcriptionResponse = buildCloudflareTranscriptionFromVtt(
        subtitleBytes.toString('utf8'),
    )

    return {
        rawPayload,
        mockedPayload,
        videoId,
        authorId,
        expectedMediaUrl:
            expectedMediaUrl ??
            (() => {
                throw new Error('Fixture missing expected TikTok media URL')
            })(),
        expectedAudioUrl:
            expectedAudioUrl ??
            (() => {
                throw new Error('Fixture missing expected TikTok audio URL')
            })(),
        description: rawPayload.itemInfo.itemStruct.desc,
        originCoverBytes,
        avatarBytes,
        transcriptionResponse,
    }
}

export function loadTiktokOpenRouterRecording(): OpenRouterRecording {
    if (!existsSync(OPENROUTER_RECORDING_PATH)) {
        throw new Error('TikTok OpenRouter recording fixture is missing')
    }

    return JSON.parse(
        readFileSync(OPENROUTER_RECORDING_PATH, 'utf8'),
    ) as OpenRouterRecording
}
