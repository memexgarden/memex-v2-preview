import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { getContentIdForUrl } from '../page-interactions/utils'
import { getFacebookPostTokenFromUrl } from '@app/common/utils/url-utils/facebook-url'

const TEST_DIR = __dirname
const FACEBOOK_ASSETS_DIR = resolve(TEST_DIR, 'facebook-assets')
const FACEBOOK_ASSET_MIME_TYPE = 'image/jpeg'

export const FACEBOOK_POST_FIXTURE_PATH = resolve(
    TEST_DIR,
    'facebook-post-10242191621270627.json',
)
export const FACEBOOK_REEL_FIXTURE_PATH = resolve(
    TEST_DIR,
    'facebook-reel-1352911250208040.json',
)
export const FACEBOOK_TOMBILYEU_POST_FIXTURE_PATH = resolve(
    TEST_DIR,
    'facebook-post-1485941442900320.json',
)
export const FACEBOOK_POST_DERIVED_FIXTURE_PATH = resolve(
    TEST_DIR,
    'facebook-post-10242191621270627.derived-fixture.json',
)
export const FACEBOOK_REEL_DERIVED_FIXTURE_PATH = resolve(
    TEST_DIR,
    'facebook-reel-1352911250208040.derived-fixture.json',
)
export const FACEBOOK_POST_URL =
    'https://www.facebook.com/sam.rosen.56/posts/pfbid02znC2yHeD8WbfB3FMVKYELfaig6kxdyBeV5wsKT8SuQ7MZDs8evcPtoVgkzVVWieol'
export const FACEBOOK_REEL_URL =
    'https://www.facebook.com/reel/1352911250208040'
export const FACEBOOK_TOMBILYEU_POST_URL =
    'https://www.facebook.com/tombilyeu/posts/pfbid0zSyr5FRMUoNmdNgKRVW4UKT3pnTmqU8mnT9aEADyVD19b5kVm7kjeqF7kn9TvWxhl'

type FacebookAuthorFixture = {
    id: string
    name: string
    profile_picture_url?: string | null
    url?: string | null
}

type FacebookAlbumPreviewFixture = {
    image_file_uri?: string | null
    type?: string | null
}

type FacebookRepresentationFixture = {
    mime_type?: string | null
    base_url?: string | null
}

type FacebookResultsFixture = {
    post_id: string
    video_id?: string | null
    url?: string | null
    author: FacebookAuthorFixture
    message?: string | null
    description?: string | null
    timestamp?: number | null
    image?:
        | string
        | {
              uri?: string | null
              image_file_uri?: string | null
          }
        | null
    album_preview?: FacebookAlbumPreviewFixture[] | null
    thumbnail_uri?: string | null
    representations?: {
        representations?: FacebookRepresentationFixture[] | null
    } | null
}

type RawFacebookFixture = {
    results: FacebookResultsFixture
}

export type LoadedFacebookFixture = {
    derived: {
        imageDescriptionsByUrl: Record<string, string>
        videoSummary?: string
        videoTranscription?: {
            text?: string
            segments?: Array<{
                start: number
                end: number
                text: string
            }>
            transcription_info?: {
                language?: string
            }
        }
    }
    url: string
    payload: RawFacebookFixture
    expected: {
        externalId: string
        postId: string
        postUrlToken?: string
        videoId?: string
        authorId: string
        authorName: string
        authorHandle?: string
        text: string
        publishedAt?: number
        imageUrls: string[]
        thumbnailUrl?: string
        audioUrl?: string
        avatarUrl?: string
        resolvedUrl: string
    }
}

export type LoadedFacebookAssetFixture = {
    bytes: Uint8Array
    mimeType: string
    path: string
}

function loadFixture(path: string): RawFacebookFixture {
    if (!existsSync(path)) {
        throw new Error(`Facebook fixture is missing: ${path}`)
    }

    return JSON.parse(readFileSync(path, 'utf8')) as RawFacebookFixture
}

function loadDerivedFixture(path: string): LoadedFacebookFixture['derived'] {
    if (!existsSync(path)) {
        throw new Error(`Facebook derived fixture is missing: ${path}`)
    }

    return JSON.parse(
        readFileSync(path, 'utf8'),
    ) as LoadedFacebookFixture['derived']
}

function extractImageUrls(payload: RawFacebookFixture): string[] {
    const urls: string[] = []
    const directImage = payload.results.image
    if (typeof directImage === 'string' && directImage.trim().length > 0) {
        urls.push(directImage.trim())
    } else if (
        directImage &&
        typeof directImage === 'object' &&
        !Array.isArray(directImage)
    ) {
        const imageRecord = directImage as {
            uri?: unknown
            image_file_uri?: unknown
        }
        if (
            typeof imageRecord.uri === 'string' &&
            imageRecord.uri.trim().length > 0
        ) {
            urls.push(imageRecord.uri.trim())
        } else if (
            typeof imageRecord.image_file_uri === 'string' &&
            imageRecord.image_file_uri.trim().length > 0
        ) {
            urls.push(imageRecord.image_file_uri.trim())
        }
    }

    const albumPreviewUrls = (payload.results.album_preview ?? [])
        .filter((item) => item?.type === 'photo')
        .map((item) => item.image_file_uri?.trim() ?? '')
        .filter((value) => value.length > 0)
    urls.push(...albumPreviewUrls)

    return [...new Set(urls)]
}

function extractAudioUrl(payload: RawFacebookFixture): string | undefined {
    return (
        payload.results.representations?.representations?.find(
            (item) => item?.mime_type === 'audio/mp4',
        )?.base_url ?? undefined
    )
}

export function loadFacebookPostFixture(): LoadedFacebookFixture {
    const payload = loadFixture(FACEBOOK_POST_FIXTURE_PATH)
    const { results } = payload

    return {
        derived: loadDerivedFixture(FACEBOOK_POST_DERIVED_FIXTURE_PATH),
        url: FACEBOOK_POST_URL,
        payload,
        expected: {
            externalId: results.post_id,
            postId: results.post_id,
            postUrlToken: getFacebookPostTokenFromUrl(
                results.url ?? FACEBOOK_POST_URL,
            ),
            authorId: results.author.id,
            authorName: results.author.name,
            authorHandle: 'sam.rosen.56',
            text: results.message ?? '',
            publishedAt:
                typeof results.timestamp === 'number'
                    ? results.timestamp * 1000
                    : undefined,
            imageUrls: extractImageUrls(payload),
            avatarUrl: results.author.profile_picture_url ?? undefined,
            resolvedUrl:
                results.url ??
                `https://www.facebook.com/sam.rosen.56/posts/${results.post_id}`,
        },
    }
}

export function loadFacebookReelFixture(): LoadedFacebookFixture {
    const payload = loadFixture(FACEBOOK_REEL_FIXTURE_PATH)
    const { results } = payload

    return {
        derived: loadDerivedFixture(FACEBOOK_REEL_DERIVED_FIXTURE_PATH),
        url: FACEBOOK_REEL_URL,
        payload,
        expected: {
            externalId: getContentIdForUrl(FACEBOOK_REEL_URL),
            postId: results.post_id,
            videoId: results.video_id ?? undefined,
            authorId: results.author.id,
            authorName: results.author.name,
            text: results.description ?? '',
            publishedAt:
                typeof results.timestamp === 'number'
                    ? results.timestamp * 1000
                    : undefined,
            imageUrls: [],
            thumbnailUrl: results.thumbnail_uri ?? undefined,
            audioUrl: extractAudioUrl(payload),
            avatarUrl: results.author.profile_picture_url ?? undefined,
            resolvedUrl: `https://www.facebook.com/watch/?v=${results.video_id ?? ''}`,
        },
    }
}

export function loadFacebookTomBilyeuPostFixture(): LoadedFacebookFixture {
    const payload = loadFixture(FACEBOOK_TOMBILYEU_POST_FIXTURE_PATH)
    const { results } = payload

    return {
        derived: {
            imageDescriptionsByUrl: {},
        },
        url: FACEBOOK_TOMBILYEU_POST_URL,
        payload,
        expected: {
            externalId: results.post_id,
            postId: results.post_id,
            postUrlToken: getFacebookPostTokenFromUrl(
                results.url ?? FACEBOOK_TOMBILYEU_POST_URL,
            ),
            authorId: results.author.id,
            authorName: results.author.name,
            authorHandle: 'tombilyeu',
            text: results.message ?? '',
            publishedAt:
                typeof results.timestamp === 'number'
                    ? results.timestamp * 1000
                    : undefined,
            imageUrls: extractImageUrls(payload),
            avatarUrl: results.author.profile_picture_url ?? undefined,
            resolvedUrl:
                results.url ??
                `https://www.facebook.com/tombilyeu/posts/${results.post_id}`,
        },
    }
}

function loadFacebookAssetBytes(path: string): Uint8Array {
    if (!existsSync(path)) {
        throw new Error(`Facebook asset fixture is missing: ${path}`)
    }

    return new Uint8Array(readFileSync(path))
}

let facebookAssetFixtureLookup: Map<string, string> | null = null

function getFacebookAssetFixtureLookup(): Map<string, string> {
    if (facebookAssetFixtureLookup) {
        return facebookAssetFixtureLookup
    }

    const postFixture = loadFacebookPostFixture()
    const reelFixture = loadFacebookReelFixture()
    const tombilyeuFixture = loadFacebookTomBilyeuPostFixture()
    const nextLookup = new Map<string, string>()

    if (postFixture.expected.avatarUrl) {
        nextLookup.set(
            postFixture.expected.avatarUrl,
            resolve(FACEBOOK_ASSETS_DIR, 'post-avatar.jpg'),
        )
    }

    postFixture.expected.imageUrls.forEach((url, index) => {
        nextLookup.set(
            url,
            resolve(FACEBOOK_ASSETS_DIR, `post-image-${index + 1}.jpg`),
        )
    })

    if (reelFixture.expected.avatarUrl) {
        nextLookup.set(
            reelFixture.expected.avatarUrl,
            resolve(FACEBOOK_ASSETS_DIR, 'reel-avatar.jpg'),
        )
    }

    if (reelFixture.expected.thumbnailUrl) {
        nextLookup.set(
            reelFixture.expected.thumbnailUrl,
            resolve(FACEBOOK_ASSETS_DIR, 'reel-thumbnail.jpg'),
        )
    }

    if (tombilyeuFixture.expected.avatarUrl) {
        nextLookup.set(
            tombilyeuFixture.expected.avatarUrl,
            resolve(FACEBOOK_ASSETS_DIR, 'tombilyeu-post-avatar.jpg'),
        )
    }
    tombilyeuFixture.expected.imageUrls.forEach((url, index) => {
        nextLookup.set(
            url,
            resolve(
                FACEBOOK_ASSETS_DIR,
                `tombilyeu-post-image-${index + 1}.jpg`,
            ),
        )
    })

    facebookAssetFixtureLookup = nextLookup
    return nextLookup
}

export function loadFacebookAssetFixture(
    url: string,
): LoadedFacebookAssetFixture {
    const path = getFacebookAssetFixtureLookup().get(url)
    if (!path) {
        throw new Error(`No Facebook asset fixture recorded for URL: ${url}`)
    }

    return {
        bytes: loadFacebookAssetBytes(path),
        mimeType: FACEBOOK_ASSET_MIME_TYPE,
        path,
    }
}
