import { extractYoutubeIdFromUrl } from '@app/common/utils/url-utils/youtube-url'
import { getTweetIdFromUrl } from '@app/common/utils/url-utils/twitter-url'
import { parseRedditUrl } from '@app/common/utils/url-utils/reddit-url'
import { getTikTokVideoIdFromUrl } from '@app/common/utils/url-utils/tiktok-url'
import { isLocalLandingDemoApiUrl } from '@app/common/features/demo-mode/types'
import { isGenericOnboardingTutorialUrl } from './content-types'

export {
    EXTENSION_ONBOARDING_QUERY_PARAM,
    EXTENSION_ONBOARDING_STARTED_PROGRESS_ID,
} from './extension-progress'

export const ONBOARDING_MEMEX_DOMAIN = 'memex.garden'
export const ONBOARDING_MEMEX_WIKIPEDIA_URL =
    'https://en.wikipedia.org/wiki/Memex'
export const ONBOARDING_YOUTUBE_VIDEO_IDS = ['jM-b5-uD6jU'] as const
export const ONBOARDING_YOUTUBE_VIDEO_URLS = ONBOARDING_YOUTUBE_VIDEO_IDS.map(
    (videoId) => `https://www.youtube.com/watch?v=${videoId}`,
)
// Pre-made summary threads for the onboarding video, owned by the read-only landing demo account.
export const LOCAL_ONBOARDING_YOUTUBE_SUMMARY_THREAD_ID =
    '76ee3b20-4d94-450c-8690-219ddb3439a5'
export const PRODUCTION_ONBOARDING_YOUTUBE_SUMMARY_THREAD_ID =
    '33d14705-454c-4fa6-8884-1b6bd70cd77b'
export const ONBOARDING_TWITTER_URL = 'https://x.com/home'
export const ONBOARDING_REDDIT_URL = 'https://www.reddit.com/'
export const ONBOARDING_TIKTOK_URL = 'https://www.tiktok.com/foryou'
export const ONBOARDING_LINKEDIN_URL = 'https://www.linkedin.com/feed/'
export const ONBOARDING_DASHBOARD_SEARCH_URL =
    'https://memex.garden/dashboard/search'
export const ONBOARDING_TUTORIAL_URLS = [
    ONBOARDING_MEMEX_WIKIPEDIA_URL,
    ...ONBOARDING_YOUTUBE_VIDEO_URLS,
    ONBOARDING_TWITTER_URL,
    ONBOARDING_REDDIT_URL,
    ONBOARDING_TIKTOK_URL,
    ONBOARDING_LINKEDIN_URL,
] as const

function normalizeComparableUrl(url: string): string {
    const trimmedUrl = url.trim()
    if (!trimmedUrl.length) {
        return ''
    }

    const urlWithProtocol = /^[a-z]+:\/\//i.test(trimmedUrl)
        ? trimmedUrl
        : `https://${trimmedUrl}`

    try {
        return new URL(urlWithProtocol).toString().toLowerCase()
    } catch {
        return urlWithProtocol.toLowerCase()
    }
}

export function isOnboardingMemexDomainUrl(url: string): boolean {
    const trimmedUrl = url.trim()
    if (!trimmedUrl.length) {
        return false
    }

    const urlWithProtocol = /^[a-z]+:\/\//i.test(trimmedUrl)
        ? trimmedUrl
        : `https://${trimmedUrl}`

    try {
        const hostname = new URL(urlWithProtocol).hostname.toLowerCase()
        return (
            hostname === ONBOARDING_MEMEX_DOMAIN ||
            hostname.endsWith(`.${ONBOARDING_MEMEX_DOMAIN}`)
        )
    } catch {
        return false
    }
}

export function isOnboardingMemexWikipediaUrl(url: string): boolean {
    return normalizeComparableUrl(url).startsWith(
        normalizeComparableUrl(ONBOARDING_MEMEX_WIKIPEDIA_URL),
    )
}

export function isOnboardingYoutubeVideoId(externalId: string): boolean {
    const normalizedExternalId = externalId.trim().toLowerCase()

    return (ONBOARDING_YOUTUBE_VIDEO_IDS as readonly string[]).some(
        (videoId) => videoId.toLowerCase() === normalizedExternalId,
    )
}

export function isOnboardingYoutubeUrl(url: string): boolean {
    const videoId = extractYoutubeIdFromUrl(url)
    return videoId != null && isOnboardingYoutubeVideoId(videoId)
}

export function isOnboardingTwitterUrl(url: string): boolean {
    const parsed = parsePlatformTutorialUrl(url, ['x.com', 'twitter.com'])
    return (
        parsed != null &&
        (/^\/(?:home\/?)?$/.test(parsed.pathname) ||
            getTweetIdFromUrl(parsed.toString()) != null)
    )
}

export function isOnboardingRedditUrl(url: string): boolean {
    const parsed = parsePlatformTutorialUrl(url, ['reddit.com'])
    return (
        parsed != null &&
        (/^\/(?:hot|new|top|best|rising)?\/?$/.test(parsed.pathname) ||
            /^\/r\/[^/]+(?:\/(?:hot|new|top|best|rising))?\/?$/.test(
                parsed.pathname,
            ) ||
            parseRedditUrl(parsed.toString()) != null)
    )
}

export function isOnboardingTikTokUrl(url: string): boolean {
    const parsed = parsePlatformTutorialUrl(url, ['tiktok.com'])
    return (
        parsed != null &&
        (/^\/(?:foryou|following)?\/?$/.test(parsed.pathname) ||
            getTikTokVideoIdFromUrl(parsed.toString()) != null)
    )
}

export function isOnboardingLinkedInUrl(url: string): boolean {
    const parsed = parsePlatformTutorialUrl(url, ['linkedin.com'])
    return (
        parsed != null &&
        /^\/(?:feed\/?|posts\/.+|feed\/update\/.+)?$/.test(parsed.pathname)
    )
}

function parsePlatformTutorialUrl(url: string, domains: string[]): URL | null {
    try {
        const parsed = new URL(normalizeComparableUrl(url))
        return /^https?:$/.test(parsed.protocol) &&
            domains.some(
                (domain) =>
                    parsed.hostname === domain ||
                    parsed.hostname.endsWith(`.${domain}`),
            )
            ? parsed
            : null
    } catch {
        return null
    }
}

export function isOnboardingTutorialUrl(url: string): boolean {
    return (
        isOnboardingMemexWikipediaUrl(url) ||
        isOnboardingYoutubeUrl(url) ||
        isOnboardingTwitterUrl(url) ||
        isOnboardingRedditUrl(url) ||
        isOnboardingTikTokUrl(url) ||
        isOnboardingLinkedInUrl(url) ||
        isGenericOnboardingTutorialUrl(url)
    )
}

export function getOnboardingYoutubeSummaryThreadId(
    apiUrl: string | undefined,
): string {
    return isLocalLandingDemoApiUrl(apiUrl)
        ? LOCAL_ONBOARDING_YOUTUBE_SUMMARY_THREAD_ID
        : PRODUCTION_ONBOARDING_YOUTUBE_SUMMARY_THREAD_ID
}
