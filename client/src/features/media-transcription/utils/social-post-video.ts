import {
    detectContentType,
    getContentIdForUrl,
    getLinkedInPostIdFromUrl,
} from '@app/common/features/page-interactions/utils'
import { parseRedditUrl } from '@app/common/features/reddit/utils/reddit-url'
import { parseFacebookUrl } from '@app/common/utils/url-utils/facebook-url'
import { parseInstagramContentUrl } from '@app/common/utils/url-utils/instagram-url'
import {
    getTikTokProfileHandleFromUrl,
    getTikTokVideoIdFromUrl,
} from '@app/common/utils/url-utils/tiktok-url'

export type SocialVideoPostType =
    | 'tiktok'
    | 'instagram'
    | 'facebook'
    | 'linkedin'
    | 'reddit'

/** Social post types whose videos the server transcribes. */
export const TRANSCRIBED_SOCIAL_VIDEO_POST_TYPES = new Set<SocialVideoPostType>(
    ['tiktok', 'facebook', 'linkedin', 'reddit'],
)

export function isTranscribedSocialVideoPostType(
    type: string | undefined,
): type is SocialVideoPostType {
    return (
        type != null &&
        TRANSCRIBED_SOCIAL_VIDEO_POST_TYPES.has(type as SocialVideoPostType)
    )
}

const SOCIAL_VIDEO_HOSTS: Array<[string, SocialVideoPostType]> = [
    ['tiktok.com', 'tiktok'],
    ['instagram.com', 'instagram'],
    ['facebook.com', 'facebook'],
    ['linkedin.com', 'linkedin'],
    ['reddit.com', 'reddit'],
]

const LINKEDIN_POST_URN_PATTERN = /^urn:li:(activity|share|ugcPost):\d+$/i
const REDDIT_PLAYER_SELECTOR = 'shreddit-player, shreddit-player-2'
const POST_CONTAINER_SELECTOR =
    'article, [role="article"], shreddit-post, [data-e2e="recommend-list-item-container"], .feed-shared-update-v2, .occludable-update'

export function getSocialVideoPostTypeForHost(
    hostname: string | undefined,
): SocialVideoPostType | null {
    const host = hostname?.toLowerCase() ?? ''
    for (const [domain, type] of SOCIAL_VIDEO_HOSTS) {
        if (host === domain || host.endsWith(`.${domain}`)) {
            return type
        }
    }
    return null
}

export function getSocialVideoPostTypeForUrl(
    url: string | undefined | null,
): SocialVideoPostType | null {
    if (!url) {
        return null
    }
    try {
        return getSocialVideoPostTypeForHost(new URL(url).hostname)
    } catch {
        return null
    }
}

/** True when the URL points at a single post (not a feed or profile). */
export function isSocialVideoPostUrl(url: string): boolean {
    return getSocialPostKey(url) != null
}

/**
 * A stable key for the post a URL points at, so different URL shapes of the
 * same post compare equal. Null when the URL is not a single post.
 */
function getSocialPostKey(url: string): string | null {
    switch (getSocialVideoPostTypeForUrl(url)) {
        case 'tiktok':
            return getTikTokVideoIdFromUrl(url) ?? null
        case 'instagram': {
            const parsed = parseInstagramContentUrl(url)
            return parsed?.type === 'post' ? getContentIdForUrl(url) : null
        }
        case 'facebook': {
            const parsed = parseFacebookUrl(url)
            if (parsed?.type === 'watch' || parsed?.type === 'reel') {
                return `video:${parsed.videoId}`
            }
            return parsed?.type === 'post' ? `post:${parsed.postToken}` : null
        }
        case 'linkedin':
            return getLinkedInPostIdFromUrl(url) ?? null
        case 'reddit':
            return parseRedditUrl(url)?.postId ?? null
        default:
            return null
    }
}

/**
 * A detected video plus the element that should anchor its overlay. Reddit
 * renders its <video> inside the player's shadow root, so the anchor is the
 * player element.
 */
export interface SocialPageVideo {
    video: HTMLVideoElement
    anchor: HTMLElement
}

export function findSocialPageVideos(document: Document): SocialPageVideo[] {
    const videos: SocialPageVideo[] = Array.from(
        document.querySelectorAll<HTMLVideoElement>('video'),
    ).map((video) => ({ video, anchor: video }))

    for (const player of Array.from(
        document.querySelectorAll<HTMLElement>(REDDIT_PLAYER_SELECTOR),
    )) {
        const video = player.shadowRoot?.querySelector('video')
        if (video) {
            videos.push({ video, anchor: player })
        }
    }

    return videos
}

export function resolveSocialPostUrlForVideo(params: {
    anchor: HTMLElement
    pageUrl: string
}): string | null {
    const postType = getSocialVideoPostTypeForUrl(params.pageUrl)
    if (!postType) {
        return null
    }

    // Only individual post pages get the button, never feeds.
    const pagePostKey = getSocialPostKey(params.pageUrl)
    if (pagePostKey == null) {
        return null
    }

    // Videos inside a different post on the page (related or recommended
    // posts) are skipped. Videos with no post of their own, such as those in
    // comments, belong to the page's post.
    const domPostUrl = resolvePostUrlFromDom(params.anchor, postType)
    if (domPostUrl != null && getSocialPostKey(domPostUrl) !== pagePostKey) {
        return null
    }
    return normalizePostUrl(params.pageUrl)
}

/** On a social post page, returns a video that matches the post or the first video if none match. */
export function findCurrentSocialPostVideoElement(params: {
    document: Document
    pageUrl: string
}): HTMLVideoElement | null {
    if (!isSocialVideoPostUrl(params.pageUrl)) {
        return null
    }

    const pagePostKey = getSocialPostKey(params.pageUrl)
    const postType = getSocialVideoPostTypeForUrl(params.pageUrl)
    const videos = findSocialPageVideos(params.document)
    const matching = videos.find(({ anchor }) => {
        const domPostUrl =
            postType != null ? resolvePostUrlFromDom(anchor, postType) : null
        return (
            domPostUrl != null && getSocialPostKey(domPostUrl) === pagePostKey
        )
    })
    return (matching ?? videos[0])?.video ?? null
}

function resolvePostUrlFromDom(
    anchor: HTMLElement,
    postType: SocialVideoPostType,
): string | null {
    let current: Element | null = anchor
    while (current && current !== anchor.ownerDocument.body) {
        const url = resolvePostUrlFromElement(current, postType)
        if (url) {
            return url
        }
        current = current.parentElement
    }
    return null
}

function resolvePostUrlFromElement(
    element: Element,
    postType: SocialVideoPostType,
): string | null {
    switch (postType) {
        case 'reddit': {
            const permalink = element.getAttribute('permalink')
            if (element.tagName === 'SHREDDIT-POST' && permalink) {
                return normalizePostUrl(
                    new URL(permalink, 'https://www.reddit.com').toString(),
                )
            }
            break
        }
        case 'linkedin': {
            const urn = element.getAttribute('data-urn')
            if (urn && LINKEDIN_POST_URN_PATTERN.test(urn)) {
                return `https://www.linkedin.com/feed/update/${urn}/`
            }
            break
        }
        case 'tiktok': {
            const videoId = element
                .querySelector('[data-more-menu-item-id]')
                ?.getAttribute('data-more-menu-item-id')
            const authorHref = element
                .querySelector('a[data-e2e="video-author-avatar"]')
                ?.getAttribute('href')
            const author = authorHref
                ? getTikTokProfileHandleFromUrl(authorHref)
                : undefined
            if (videoId && /^\d+$/.test(videoId) && author) {
                return `https://www.tiktok.com/@${author}/video/${videoId}`
            }
            break
        }
    }

    // Only look for links once we reach a post container, otherwise a video
    // could pick up a link from a neighbouring post.
    if (!element.matches(POST_CONTAINER_SELECTOR)) {
        return null
    }

    for (const link of Array.from(
        element.querySelectorAll<HTMLAnchorElement>('a[href]'),
    )) {
        const href = toAbsoluteUrl(link.getAttribute('href') ?? link.href)
        if (
            href &&
            getSocialVideoPostTypeForUrl(href) === postType &&
            isSocialVideoPostUrl(href)
        ) {
            return normalizePostUrl(href)
        }
    }
    return null
}

function toAbsoluteUrl(href: string): string | null {
    try {
        return new URL(href, window.location.href).toString()
    } catch {
        return null
    }
}

function normalizePostUrl(url: string): string {
    try {
        const parsed = new URL(url)
        parsed.hash = ''
        if (detectContentType(url) !== 'facebook') {
            parsed.search = ''
        }
        return parsed.toString()
    } catch {
        return url
    }
}

/** Picks the playing video, or else the one most visible in the viewport. */
export function pickActiveVideo<T extends { video: HTMLVideoElement }>(
    candidates: T[],
): T | null {
    const playing = candidates.find(
        ({ video }) => !video.paused && !video.ended,
    )
    if (playing) {
        return playing
    }

    let best: T | null = null
    let bestVisibleArea = 0
    for (const candidate of candidates) {
        const rect = candidate.video.getBoundingClientRect()
        const visibleWidth =
            Math.min(rect.right, window.innerWidth) - Math.max(rect.left, 0)
        const visibleHeight =
            Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0)
        const visibleArea =
            Math.max(0, visibleWidth) * Math.max(0, visibleHeight)
        if (visibleArea > bestVisibleArea) {
            bestVisibleArea = visibleArea
            best = candidate
        }
    }
    return best
}
