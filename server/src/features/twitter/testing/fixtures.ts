import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { gunzipSync } from 'node:zlib'
import type { MediaTranscriptionResponse } from '~/features/media-transcription/services'
import {
    normalizeTwttrApiTweetPayload,
    normalizeTwttrApiUserPayload,
} from '../services/normalize-twttrapi-payload'
import { parseTwitterProfilePayload } from '../utils/parse-twitter-profile-payload'

const TEST_DIR = __dirname
const PREVIEW_SEEDS_DIR = resolve(TEST_DIR, 'preview-seeds')
const TWTTRAPI_FIXTURES_DIR = resolve(TEST_DIR, 'twttrapi')

export const RAW_TWEET_FIXTURE_PATH = resolve(
    TEST_DIR,
    'tweet-2033205282717741395.json',
)
export const RAW_TWEET_DERIVED_FIXTURE_PATH = resolve(
    TEST_DIR,
    'tweet-2033205282717741395.derived-fixture.json',
)
export const RAW_CLOUDFLARE_FIXTURE_PATH = resolve(
    TEST_DIR,
    'tweet-2033205282717741395.cloudflare-transcription.json',
)
export const RAW_GROQ_FIXTURE_PATH = resolve(
    TEST_DIR,
    'tweet-2033205282717741395.groq-transcription.json',
)
export const RAW_TWITTER_PROFILE_FIXTURE_PATH = resolve(
    TEST_DIR,
    'profile-andrewyang.json',
)
export const RAW_TWEET_YOUTUBE_REFERENCE_FIXTURE_PATH = resolve(
    TEST_DIR,
    'tweet-2038284524535316686.json',
)
export const RAW_TWEET_YOUTUBE_MENTION_FIXTURE_PATH = resolve(
    TWTTRAPI_FIXTURES_DIR,
    'tweet-2038033371863847418.json.gz.base64',
)
const RAW_TWTTRAPI_TWEET_FIXTURE_PATH = resolve(
    TWTTRAPI_FIXTURES_DIR,
    'tweet-2033205282717741395.json.gz.base64',
)
const RAW_TWTTRAPI_PROFILE_FIXTURE_PATH = resolve(
    TWTTRAPI_FIXTURES_DIR,
    'profile-andrewyang.json.gz.base64',
)
export const TWEET_FIXTURE_ID = '2033205282717741395'
export const TWEET_FIXTURE_URL =
    'https://x.com/signulll/status/2033205282717741395'
export const TWEET_FIXTURE_VIDEO_URL =
    'https://video.twimg.com/amplify_video/2033205206637322240/pl/hDCbSnwRzCVenx3M.m3u8?v=c32'
export const TWEET_YOUTUBE_REFERENCE_FIXTURE_ID = '2038284524535316686'
export const TWEET_YOUTUBE_REFERENCE_FIXTURE_URL =
    'https://x.com/lennysan/status/2038284524535316686'
export const TWEET_YOUTUBE_REFERENCE_VIDEO_ID = 'DIa0MYJzM5I'
export const TWEET_YOUTUBE_REFERENCE_VIDEO_URL =
    'https://www.youtube.com/watch?v=DIa0MYJzM5I'
export const TWEET_YOUTUBE_MENTION_FIXTURE_ID = '2038033371863847418'
export const TWEET_YOUTUBE_MENTION_FIXTURE_URL =
    'https://x.com/simonxcode/status/2038033371863847418'
export const TWEET_YOUTUBE_MENTION_VIDEO_ID = 'bkkwlEK6_hQ'
export const TWEET_YOUTUBE_MENTION_VIDEO_URL =
    'https://www.youtube.com/watch?v=bkkwlEK6_hQ'
export const TWITTER_PROFILE_FIXTURE_HANDLE = 'AndrewYang'
export const TWITTER_PROFILE_FIXTURE_EXTERNAL_ID = 'andrewyang'
export const TWITTER_PROFILE_FIXTURE_URL = 'https://x.com/AndrewYang'

export type LoadedTweetVideoTranscriptFixture = {
    derived: {
        imageOnlyDescription: string
        mixedTopLevelImageDescription: string
        mixedThumbnailDescription: string
        videoSummary: string
        videoThumbnailDescription: string
    }
    transcriptionResponse: MediaTranscriptionResponse
    transcriptionVideoUrl: string
    transcriptSearchPhrase: string
    tweetId: string
    tweetUrl: string
    tweetPayload: unknown
}

export type LoadedTwitterProfileFixture = {
    authorHandle: string
    externalId: string
    url: string
    payload: unknown
}

export type LoadedTweetYoutubeReferenceFixture = {
    tweetId: string
    tweetUrl: string
    youtubeVideoId: string
    youtubeUrl: string
    tweetPayload: unknown
}

export type LoadedTwitterPreviewSeedFixture = {
    handle: string
    twitterUserId: string
    twitterName: string
    fetchedAt?: string
    profilePayload: unknown
    assets: Array<{
        assetId?: string
        filePath: string
        kind: string
        relativePath: string
        sourceUrl: string
        tweetId?: string
    }>
    tweetFixtures: Array<{
        tweetId: string
        payload: unknown
    }>
}

type TwitterPreviewSeedManifest = {
    username?: unknown
    twitterUserId?: unknown
    fetchedAt?: unknown
    tweetIds?: unknown
    assets?: unknown
}

function normalizeHandle(value: string): string {
    return value.trim().replace(/^@+/, '').toLowerCase()
}

function loadCompressedTwttrApiFixture(path: string): unknown {
    return JSON.parse(
        gunzipSync(
            Buffer.from(readFileSync(path, 'utf8').trim(), 'base64'),
        ).toString('utf8'),
    )
}

function mapGroqFixtureToCloudflareResponse(
    payload: string,
): MediaTranscriptionResponse {
    const groqResponse = JSON.parse(payload) as {
        text?: string
        language?: string
        segments?: Array<{
            start: number
            end: number
            text: string
        }>
    }

    return {
        text: groqResponse.text,
        segments: groqResponse.segments,
        transcription_info: {
            language: groqResponse.language,
        },
    }
}

export function loadTweetVideoTranscriptFixture(): LoadedTweetVideoTranscriptFixture {
    if (!existsSync(RAW_TWTTRAPI_TWEET_FIXTURE_PATH)) {
        throw new Error('Tweet video transcript fixtures are missing')
    }
    if (!existsSync(RAW_TWEET_DERIVED_FIXTURE_PATH)) {
        throw new Error('Tweet derived fixture is missing')
    }

    const transcriptionResponse = existsSync(RAW_CLOUDFLARE_FIXTURE_PATH)
        ? (JSON.parse(
              readFileSync(RAW_CLOUDFLARE_FIXTURE_PATH, 'utf8'),
          ) as MediaTranscriptionResponse)
        : existsSync(RAW_GROQ_FIXTURE_PATH)
          ? mapGroqFixtureToCloudflareResponse(
                readFileSync(RAW_GROQ_FIXTURE_PATH, 'utf8'),
            )
          : null

    if (!transcriptionResponse) {
        throw new Error('Tweet transcription fixture is missing')
    }

    const firstSegment = transcriptionResponse.segments?.find(
        (segment) =>
            typeof segment.text === 'string' && segment.text.trim().length > 0,
    )
    if (!firstSegment) {
        throw new Error('Transcription fixture is missing transcript segments')
    }

    return {
        derived: JSON.parse(
            readFileSync(RAW_TWEET_DERIVED_FIXTURE_PATH, 'utf8'),
        ) as LoadedTweetVideoTranscriptFixture['derived'],
        transcriptionResponse,
        transcriptionVideoUrl: TWEET_FIXTURE_VIDEO_URL,
        transcriptSearchPhrase: firstSegment.text
            .trim()
            .split(/\s+/)
            .slice(0, 6)
            .join(' '),
        tweetId: TWEET_FIXTURE_ID,
        tweetUrl: TWEET_FIXTURE_URL,
        tweetPayload: normalizeTwttrApiTweetPayload(
            loadCompressedTwttrApiFixture(RAW_TWTTRAPI_TWEET_FIXTURE_PATH),
        ),
    }
}

export function loadTwitterProfileFixture(): LoadedTwitterProfileFixture {
    if (!existsSync(RAW_TWTTRAPI_PROFILE_FIXTURE_PATH)) {
        throw new Error('Twitter profile fixture is missing')
    }

    return {
        authorHandle: TWITTER_PROFILE_FIXTURE_HANDLE,
        externalId: TWITTER_PROFILE_FIXTURE_EXTERNAL_ID,
        url: TWITTER_PROFILE_FIXTURE_URL,
        payload: normalizeTwttrApiUserPayload(
            loadCompressedTwttrApiFixture(RAW_TWTTRAPI_PROFILE_FIXTURE_PATH),
        ),
    }
}

export function loadTweetYoutubeReferenceFixture(): LoadedTweetYoutubeReferenceFixture {
    if (!existsSync(RAW_TWEET_YOUTUBE_REFERENCE_FIXTURE_PATH)) {
        throw new Error('Tweet youtube reference fixture is missing')
    }

    return {
        tweetId: TWEET_YOUTUBE_REFERENCE_FIXTURE_ID,
        tweetUrl: TWEET_YOUTUBE_REFERENCE_FIXTURE_URL,
        youtubeVideoId: TWEET_YOUTUBE_REFERENCE_VIDEO_ID,
        youtubeUrl: TWEET_YOUTUBE_REFERENCE_VIDEO_URL,
        tweetPayload: JSON.parse(
            readFileSync(RAW_TWEET_YOUTUBE_REFERENCE_FIXTURE_PATH, 'utf8'),
        ),
    }
}

export function loadTweetYoutubeMentionFixture(): LoadedTweetYoutubeReferenceFixture {
    return {
        tweetId: TWEET_YOUTUBE_MENTION_FIXTURE_ID,
        tweetUrl: TWEET_YOUTUBE_MENTION_FIXTURE_URL,
        youtubeVideoId: TWEET_YOUTUBE_MENTION_VIDEO_ID,
        youtubeUrl: TWEET_YOUTUBE_MENTION_VIDEO_URL,
        tweetPayload: normalizeTwttrApiTweetPayload(
            loadCompressedTwttrApiFixture(
                RAW_TWEET_YOUTUBE_MENTION_FIXTURE_PATH,
            ),
        ),
    }
}

export function loadTwitterPreviewSeedFixture(
    handle: string,
): LoadedTwitterPreviewSeedFixture | null {
    const normalizedHandle = normalizeHandle(handle)
    if (!normalizedHandle) {
        return null
    }

    const fixtureDir = resolve(PREVIEW_SEEDS_DIR, normalizedHandle)
    const manifestPath = resolve(fixtureDir, 'manifest.json')
    const profilePath = resolve(fixtureDir, 'profile.json')

    if (!existsSync(manifestPath) || !existsSync(profilePath)) {
        return null
    }

    const manifest = JSON.parse(
        readFileSync(manifestPath, 'utf8'),
    ) as TwitterPreviewSeedManifest
    const tweetIds = Array.isArray(manifest.tweetIds)
        ? manifest.tweetIds.filter(
              (tweetId): tweetId is string =>
                  typeof tweetId === 'string' && tweetId.trim().length > 0,
          )
        : []

    if (
        typeof manifest.username !== 'string' ||
        manifest.username.trim().length === 0
    ) {
        throw new Error(
            `Twitter preview seed manifest is missing username for "${normalizedHandle}"`,
        )
    }
    if (
        typeof manifest.twitterUserId !== 'string' ||
        manifest.twitterUserId.trim().length === 0
    ) {
        throw new Error(
            `Twitter preview seed manifest is missing twitterUserId for "${normalizedHandle}"`,
        )
    }
    if (tweetIds.length === 0) {
        throw new Error(
            `Twitter preview seed manifest is missing tweet ids for "${normalizedHandle}"`,
        )
    }

    const assets = Array.isArray(manifest.assets)
        ? manifest.assets.flatMap((asset) => {
              if (typeof asset !== 'object' || asset == null) {
                  return []
              }

              const assetRecord = asset as Record<string, unknown>
              if (
                  typeof assetRecord.kind !== 'string' ||
                  typeof assetRecord.relativePath !== 'string' ||
                  typeof assetRecord.sourceUrl !== 'string'
              ) {
                  return []
              }

              return [
                  {
                      assetId:
                          typeof assetRecord.assetId === 'string'
                              ? assetRecord.assetId
                              : undefined,
                      filePath: resolve(fixtureDir, assetRecord.relativePath),
                      kind: assetRecord.kind,
                      relativePath: assetRecord.relativePath,
                      sourceUrl: assetRecord.sourceUrl,
                      tweetId:
                          typeof assetRecord.tweetId === 'string'
                              ? assetRecord.tweetId
                              : undefined,
                  },
              ]
          })
        : []

    const profilePayload = JSON.parse(readFileSync(profilePath, 'utf8'))
    const parsedProfile = parseTwitterProfilePayload(profilePayload)

    return {
        handle: normalizeHandle(parsedProfile.author_handle),
        twitterUserId: manifest.twitterUserId.trim(),
        twitterName: parsedProfile.author_name,
        fetchedAt:
            typeof manifest.fetchedAt === 'string'
                ? manifest.fetchedAt
                : undefined,
        profilePayload,
        assets,
        tweetFixtures: tweetIds.map((tweetId) => ({
            tweetId,
            payload: JSON.parse(
                readFileSync(
                    resolve(fixtureDir, `tweet-${tweetId}.json`),
                    'utf8',
                ),
            ),
        })),
    }
}
