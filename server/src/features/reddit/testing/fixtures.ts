import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type {
    Reddit3PostResponse,
    Reddit60SubredditAboutResponse,
} from '../services'

const TEST_DIR = __dirname

export const REDDIT_FIXTURE_URL =
    'https://www.reddit.com/r/Supplements/comments/1n7e3n9/largest_summary_of_supplements_for_depression/'
export const REDDIT_VIDEO_FIXTURE_URL =
    'https://www.reddit.com/r/HubermanSerious/comments/1r46b4r/feeling_like_sht_try_the_huberman_inspired/'

type RecordedReddit3ApiResponse = {
    status: number
    headers: Record<string, string>
    body: Reddit3PostResponse
}

type RecordedSubredditAboutResponse = Reddit60SubredditAboutResponse
type RecordedRedditDerivedFixture = {
    fallbackVideoTranscript: {
        text: string
        segments: Array<{
            start: number
            end: number
            text: string
        }>
        transcription_info?: {
            language?: string
        }
    }
    inlineImageDescription: string
    videoSummary: string
    videoThumbnailDescription: string
    videoTranscript: {
        text: string
        segments: Array<{
            start: number
            end: number
            text: string
        }>
        transcription_info?: {
            language?: string
        }
    }
}
const REDDIT_DERIVED_FIXTURE_PATH = resolve(
    TEST_DIR,
    'reddit-video-derived-fixture.json',
)

export type LoadedRedditFixture = {
    rawResponse: RecordedReddit3ApiResponse
    rawBody: Reddit3PostResponse
    postUrl: string
    rateLimitHeaders: Record<string, string>
    status: number
}

export type LoadedSubredditFixture = {
    rawBody: Reddit60SubredditAboutResponse
    subredditName: string
}

export type LoadedRedditDerivedFixture = RecordedRedditDerivedFixture

function loadRecordedRedditFixture(params: {
    fileName: string
    postUrl: string
}): LoadedRedditFixture {
    const rawFixturePath = resolve(TEST_DIR, params.fileName)
    if (!existsSync(rawFixturePath)) {
        throw new Error('Reddit test fixture is missing')
    }

    const rawResponse = JSON.parse(
        readFileSync(rawFixturePath, 'utf8'),
    ) as RecordedReddit3ApiResponse

    return {
        rawResponse,
        rawBody: rawResponse.body,
        postUrl: params.postUrl,
        rateLimitHeaders: rawResponse.headers,
        status: rawResponse.status,
    }
}

export function loadRedditFixture(): LoadedRedditFixture {
    return loadRecordedRedditFixture({
        fileName: 'reddit3-post-1n7e3n9-response.json',
        postUrl: REDDIT_FIXTURE_URL,
    })
}

export function loadRedditVideoFixture(): LoadedRedditFixture {
    return loadRecordedRedditFixture({
        fileName: 'reddit3-post-1r46b4r-response.json',
        postUrl: REDDIT_VIDEO_FIXTURE_URL,
    })
}

export function loadSubredditFixture(): LoadedSubredditFixture {
    const rawFixturePath = resolve(
        TEST_DIR,
        'subreddit-about-pkms-response.json',
    )
    if (!existsSync(rawFixturePath)) {
        throw new Error('Subreddit test fixture is missing')
    }

    return {
        rawBody: JSON.parse(
            readFileSync(rawFixturePath, 'utf8'),
        ) as RecordedSubredditAboutResponse,
        subredditName: 'PKMS',
    }
}

export function loadRedditDerivedFixture(): LoadedRedditDerivedFixture {
    if (!existsSync(REDDIT_DERIVED_FIXTURE_PATH)) {
        throw new Error('Reddit derived fixture is missing')
    }

    return JSON.parse(
        readFileSync(REDDIT_DERIVED_FIXTURE_PATH, 'utf8'),
    ) as LoadedRedditDerivedFixture
}

export function createReddit3ApiResponse(
    options: {
        requestsLimit?: number
        requestsRemaining?: number
        requestsReset?: number
    } = {},
): Response {
    const fixture = loadRedditFixture()
    const headers = new Headers({
        ...fixture.rateLimitHeaders,
        ...(options.requestsLimit != null && {
            'x-ratelimit-requests-limit': `${options.requestsLimit}`,
        }),
        ...(options.requestsRemaining != null && {
            'x-ratelimit-requests-remaining': `${options.requestsRemaining}`,
        }),
        ...(options.requestsReset != null && {
            'x-ratelimit-requests-reset': `${options.requestsReset}`,
        }),
    })

    return new Response(JSON.stringify(fixture.rawBody), {
        status: fixture.status,
        headers,
    })
}
