import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { getInstagramPostShortcodeFromUrl } from '../../utils/url-utils/instagram-url'

const TEST_DIR = __dirname
const INSTAGRAM_ASSETS_DIR = resolve(TEST_DIR, 'instagram-assets')

export const INSTAGRAM_PROFILE_URL = 'https://www.instagram.com/dennnis0/'
export const INSTAGRAM_REEL_URL = 'https://www.instagram.com/reels/DW4oxjbE7wh/'
export const INSTAGRAM_POST_URL = 'https://www.instagram.com/p/DaOJhJIklSi'
export const INSTAGRAM_REEL_AUTHOR_PROFILE_URL =
    'https://www.instagram.com/chrisrburk/'
export const INSTAGRAM_POST_AUTHOR_PROFILE_URL =
    'https://www.instagram.com/bryanjohnson_/'

const INSTAGRAM_PROFILE_FIXTURE_PATH = resolve(
    TEST_DIR,
    'instagram-profile-dennnis0.json',
)
const INSTAGRAM_REEL_FIXTURE_PATH = resolve(
    TEST_DIR,
    'instagram-reel-DW4oxjbE7wh.json',
)
const INSTAGRAM_POST_FIXTURE_PATH = resolve(
    TEST_DIR,
    'instagram-post-DaOJhJIklSi.json',
)
const INSTAGRAM_REEL_AUTHOR_PROFILE_FIXTURE_PATH = resolve(
    TEST_DIR,
    'instagram-profile-chrisrburk.json',
)
const INSTAGRAM_POST_AUTHOR_PROFILE_FIXTURE_PATH = resolve(
    TEST_DIR,
    'instagram-profile-bryanjohnson_.json',
)

const INSTAGRAM_PROFILE_DERIVED_FIXTURE_PATH = resolve(
    TEST_DIR,
    'instagram-profile-dennnis0.derived-fixture.json',
)
const INSTAGRAM_REEL_DERIVED_FIXTURE_PATH = resolve(
    TEST_DIR,
    'instagram-reel-DW4oxjbE7wh.derived-fixture.json',
)
const INSTAGRAM_POST_DERIVED_FIXTURE_PATH = resolve(
    TEST_DIR,
    'instagram-post-DaOJhJIklSi.derived-fixture.json',
)
const INSTAGRAM_REEL_AUTHOR_PROFILE_DERIVED_FIXTURE_PATH = resolve(
    TEST_DIR,
    'instagram-profile-chrisrburk.derived-fixture.json',
)
const INSTAGRAM_POST_AUTHOR_PROFILE_DERIVED_FIXTURE_PATH = resolve(
    TEST_DIR,
    'instagram-profile-bryanjohnson_.derived-fixture.json',
)

type InstagramMediaFixture = {
    url?: string
    thumb?: string
    is_video?: boolean
    caption?: string
}

type InstagramOwnerFixture = {
    username?: string
    id?: string | number
    profile_picture?: string
    follower_count?: number
    following_count?: number
    biography?: string
    full_name?: string
    is_private?: boolean
    is_verified?: boolean
    bio_links?: string[]
}

export type RawInstagramFixture = {
    media?: InstagramMediaFixture[]
    owner?: InstagramOwnerFixture
}

export type InstagramTranscriptionFixture = {
    text?: string
    segments?: Array<{
        start: number
        end: number
        text: string
        speakerId?: string
    }>
    transcription_info?: {
        language?: string
        duration?: number
    }
}

export type InstagramDerivedFixture = {
    sourceUrl: string
    recordedAt: string
    owner?: InstagramOwnerFixture
    assetsByUrl: Record<
        string,
        {
            path: string
            contentType: string
            byteLength: number
        }
    >
    imageDescriptionsByUrl: Record<string, string>
    videoTranscriptionsByUrl: Record<string, InstagramTranscriptionFixture>
    videoSummariesByUrl: Record<string, string>
}

export type LoadedInstagramFixture = {
    url: string
    payload: RawInstagramFixture
    derived: InstagramDerivedFixture
    expected: {
        externalId: string
        username: string
        displayName?: string
        caption?: string
        imageUrls: string[]
        thumbnailUrls: string[]
        videoUrls: string[]
        avatarUrl?: string
    }
}

export type LoadedInstagramAssetFixture = {
    bytes: Uint8Array
    mimeType: string
    path: string
}

function loadJson<T>(path: string): T {
    if (!existsSync(path)) {
        throw new Error(`Instagram fixture is missing: ${path}`)
    }
    return JSON.parse(readFileSync(path, 'utf8')) as T
}

function normalizeAssetUrl(url: string): string {
    return url.startsWith('//') ? `https:${url}` : url
}

function getCaption(payload: RawInstagramFixture): string | undefined {
    return payload.media
        ?.map((entry) => entry.caption?.trim())
        .find((caption): caption is string => !!caption)
}

function getImageUrls(payload: RawInstagramFixture): string[] {
    return [
        ...new Set(
            payload.media
                ?.filter((entry) => entry.is_video !== true)
                .map((entry) => entry.url?.trim())
                .filter((url): url is string => !!url)
                .map(normalizeAssetUrl) ?? [],
        ),
    ]
}

function getThumbnailUrls(payload: RawInstagramFixture): string[] {
    return [
        ...new Set(
            payload.media
                ?.filter((entry) => entry.is_video === true)
                .map((entry) => entry.thumb?.trim())
                .filter((url): url is string => !!url)
                .map(normalizeAssetUrl) ?? [],
        ),
    ]
}

function getVideoUrls(payload: RawInstagramFixture): string[] {
    return [
        ...new Set(
            payload.media
                ?.filter((entry) => entry.is_video === true)
                .map((entry) => entry.url?.trim())
                .filter((url): url is string => !!url)
                .map(normalizeAssetUrl) ?? [],
        ),
    ]
}

function loadInstagramFixture(params: {
    url: string
    externalId: string
    payloadPath: string
    derivedPath: string
}): LoadedInstagramFixture {
    const payload = loadJson<RawInstagramFixture>(params.payloadPath)
    const derived = loadJson<InstagramDerivedFixture>(params.derivedPath)
    const username = payload.owner?.username?.trim()
    if (!username) {
        throw new Error(
            `Instagram fixture missing owner.username: ${params.url}`,
        )
    }

    return {
        url: params.url,
        payload,
        derived,
        expected: {
            externalId: params.externalId,
            username,
            displayName: payload.owner?.full_name,
            caption: getCaption(payload),
            imageUrls: getImageUrls(payload),
            thumbnailUrls: getThumbnailUrls(payload),
            videoUrls: getVideoUrls(payload),
            avatarUrl: payload.owner?.profile_picture
                ? normalizeAssetUrl(payload.owner.profile_picture)
                : undefined,
        },
    }
}

export function loadInstagramProfileFixture(): LoadedInstagramFixture {
    return loadInstagramFixture({
        url: INSTAGRAM_PROFILE_URL,
        externalId: 'dennnis0',
        payloadPath: INSTAGRAM_PROFILE_FIXTURE_PATH,
        derivedPath: INSTAGRAM_PROFILE_DERIVED_FIXTURE_PATH,
    })
}

export function loadInstagramReelFixture(): LoadedInstagramFixture {
    const externalId = getInstagramPostShortcodeFromUrl(INSTAGRAM_REEL_URL)
    if (!externalId) {
        throw new Error('Instagram reel fixture URL missing shortcode')
    }

    return loadInstagramFixture({
        url: INSTAGRAM_REEL_URL,
        externalId,
        payloadPath: INSTAGRAM_REEL_FIXTURE_PATH,
        derivedPath: INSTAGRAM_REEL_DERIVED_FIXTURE_PATH,
    })
}

export function loadInstagramPostFixture(): LoadedInstagramFixture {
    const externalId = getInstagramPostShortcodeFromUrl(INSTAGRAM_POST_URL)
    if (!externalId) {
        throw new Error('Instagram post fixture URL missing shortcode')
    }

    return loadInstagramFixture({
        url: INSTAGRAM_POST_URL,
        externalId,
        payloadPath: INSTAGRAM_POST_FIXTURE_PATH,
        derivedPath: INSTAGRAM_POST_DERIVED_FIXTURE_PATH,
    })
}

export function loadInstagramReelAuthorProfileFixture(): LoadedInstagramFixture {
    return loadInstagramFixture({
        url: INSTAGRAM_REEL_AUTHOR_PROFILE_URL,
        externalId: 'chrisrburk',
        payloadPath: INSTAGRAM_REEL_AUTHOR_PROFILE_FIXTURE_PATH,
        derivedPath: INSTAGRAM_REEL_AUTHOR_PROFILE_DERIVED_FIXTURE_PATH,
    })
}

export function loadInstagramPostAuthorProfileFixture(): LoadedInstagramFixture {
    return loadInstagramFixture({
        url: INSTAGRAM_POST_AUTHOR_PROFILE_URL,
        externalId: 'bryanjohnson_',
        payloadPath: INSTAGRAM_POST_AUTHOR_PROFILE_FIXTURE_PATH,
        derivedPath: INSTAGRAM_POST_AUTHOR_PROFILE_DERIVED_FIXTURE_PATH,
    })
}

export function loadInstagramAssetFixture(
    fixture: LoadedInstagramFixture,
    url: string,
): LoadedInstagramAssetFixture {
    const normalizedUrl = normalizeAssetUrl(url)
    const asset = fixture.derived.assetsByUrl[normalizedUrl]
    if (!asset) {
        throw new Error(`No Instagram asset fixture recorded for URL: ${url}`)
    }

    const path = resolve(TEST_DIR, asset.path)
    if (!path.startsWith(INSTAGRAM_ASSETS_DIR)) {
        throw new Error(`Unexpected Instagram asset path: ${path}`)
    }
    if (!existsSync(path)) {
        throw new Error(`Instagram asset fixture is missing: ${path}`)
    }

    return {
        bytes: new Uint8Array(readFileSync(path)),
        mimeType: asset.contentType,
        path,
    }
}
