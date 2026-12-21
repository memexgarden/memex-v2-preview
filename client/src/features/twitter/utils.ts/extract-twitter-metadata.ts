import { isMemexPage, isMemexUrl } from '@/utils/memex-url-utils'
export {
    getTweetIdFromUrl,
    getTwitterHandleFromUrl,
    getTwitterProfileIdFromUrl,
} from '@app/common/utils/url-utils/twitter-url'
import { getTweetIdFromUrl } from '@app/common/utils/url-utils/twitter-url'

function isCanonicalStatusUrl(url: string): boolean {
    const tweetId = getTweetIdFromUrl(url)
    if (!tweetId) {
        return false
    }

    try {
        const pathname = new URL(url).pathname.replace(/\/+$/, '')
        return pathname.endsWith(`/status/${tweetId}`)
    } catch {
        return false
    }
}

export function getTweetUrlFromElement(element: HTMLElement): string | null {
    // X stopped marking posts with data-testid="tweet" (Dec 2026); each post
    // is still its own <article>.
    const tweetContainerSelector = isMemexUrl(window.location.href)
        ? 'div[data-testid="tweet"]'
        : 'article'
    let article: HTMLElement | null = null
    if (isMemexUrl(window.location.href)) {
        article = element.closest(tweetContainerSelector)
    } else {
        article = element.closest(tweetContainerSelector)
    }

    if (!article) {
        return null
    }

    const statusLinks = Array.from(
        article.querySelectorAll('a[href*="/status/"]'),
    ).filter((link) => link.closest(tweetContainerSelector) === article)

    const validStatusLinks = statusLinks.filter((link) =>
        getTweetIdFromUrl((link as HTMLAnchorElement).href),
    ) as HTMLAnchorElement[]

    const canonicalStatusLink = validStatusLinks.find((link) =>
        isCanonicalStatusUrl(link.href),
    )
    if (canonicalStatusLink) {
        return canonicalStatusLink.href
    }

    if (validStatusLinks.length > 0) {
        return validStatusLinks[0].href
    }

    return null
}
