import { normalizeTwitterHandle } from '../twitter/normalize-twitter-handle'
import { isHostOnDomain, parseUrlWithDefaultHttps } from './url-host'

const TWITTER_DOMAINS = ['x.com', 'twitter.com']

function parseTwitterUrl(url: string): URL | null {
    const parsed = parseUrlWithDefaultHttps(url)
    return parsed &&
        TWITTER_DOMAINS.some((domain) =>
            isHostOnDomain(parsed.hostname, domain),
        )
        ? parsed
        : null
}

export function getTweetIdFromUrl(url: string): string | null {
    const parsed = parseTwitterUrl(url)
    return parsed?.pathname.match(/\/status\/([^/]+)/)?.[1] ?? null
}

export function getTwitterHandleFromUrl(url: string): string | null {
    const parsed = parseTwitterUrl(url)
    return parsed?.pathname.split('/')[1] || null
}

export function getTwitterProfileIdFromUrl(url: string): string | null {
    const parsed = parseTwitterUrl(url)
    if (!parsed) {
        return null
    }

    const { pathname } = parsed
    const hasNoExcludedPaths =
        !pathname.includes('/status/') &&
        !pathname.includes('/i/') &&
        !pathname.includes('/notifications') &&
        !pathname.includes('/explore') &&
        !pathname.includes('/messages') &&
        !pathname.includes('/search') &&
        !pathname.includes('/home') &&
        !pathname.includes('/settings') &&
        !pathname.includes('/tos') &&
        !pathname.includes('/privacy')

    if (!hasNoExcludedPaths) {
        return null
    }

    return getTwitterHandleFromUrl(url)
}
