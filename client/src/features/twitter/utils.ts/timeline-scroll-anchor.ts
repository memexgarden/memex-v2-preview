import { isTwitterTimelineHost } from '@/features/core/utils/twitter-timeline-url'
import {
    getTweetIdFromUrl,
    getTweetUrlFromElement,
} from './extract-twitter-metadata'

export {
    isTwitterHomeTimelineUrl,
    isTwitterTimelineHost,
} from '@/features/core/utils/twitter-timeline-url'

export type TwitterTimelineScrollAnchor = {
    tweetId: string | null
    top: number | null
    scrollX: number
    scrollY: number
}

const TWEET_ARTICLE_SELECTOR = 'article[data-testid="tweet"]'
const RESTORE_SCROLL_TOLERANCE_PX = 1
const RESTORE_RETRY_DELAYS_MS = [50, 150, 300, 600, 1000]
const USER_SCROLL_KEYS = new Set([
    ' ',
    'ArrowDown',
    'ArrowUp',
    'End',
    'Home',
    'PageDown',
    'PageUp',
])

function isTopLevelTweetArticle(article: HTMLElement): boolean {
    return article.parentElement?.closest(TWEET_ARTICLE_SELECTOR) == null
}

function getVisibleTweetScore(
    article: HTMLElement,
    viewportHeight: number,
): number | null {
    const rect = article.getBoundingClientRect()
    if (rect.height <= 0 || rect.bottom <= 0 || rect.top >= viewportHeight) {
        return null
    }

    return Math.max(rect.top, 0)
}

function findTweetArticleById(tweetId: string): HTMLElement | null {
    const articles = Array.from(
        document.querySelectorAll<HTMLElement>(TWEET_ARTICLE_SELECTOR),
    ).filter(isTopLevelTweetArticle)

    return (
        articles.find((article) => {
            const tweetUrl = getTweetUrlFromElement(article)
            return tweetUrl ? getTweetIdFromUrl(tweetUrl) === tweetId : false
        }) ?? null
    )
}

export function captureTwitterTimelineScrollAnchor(): TwitterTimelineScrollAnchor | null {
    if (!isTwitterTimelineHost()) {
        return null
    }

    const viewportHeight =
        window.innerHeight || document.documentElement.clientHeight
    const articles = Array.from(
        document.querySelectorAll<HTMLElement>(TWEET_ARTICLE_SELECTOR),
    ).filter(isTopLevelTweetArticle)
    let bestArticle: HTMLElement | null = null
    let bestScore = Number.POSITIVE_INFINITY

    for (const article of articles) {
        const score = getVisibleTweetScore(article, viewportHeight)
        if (score == null || score >= bestScore) {
            continue
        }

        bestArticle = article
        bestScore = score
    }

    if (!bestArticle) {
        return {
            tweetId: null,
            top: null,
            scrollX: window.scrollX,
            scrollY: window.scrollY,
        }
    }

    const tweetUrl = getTweetUrlFromElement(bestArticle)
    if (!tweetUrl) {
        return {
            tweetId: null,
            top: null,
            scrollX: window.scrollX,
            scrollY: window.scrollY,
        }
    }

    const tweetId = getTweetIdFromUrl(tweetUrl)
    if (!tweetId) {
        return {
            tweetId: null,
            top: null,
            scrollX: window.scrollX,
            scrollY: window.scrollY,
        }
    }

    return {
        tweetId,
        top: bestArticle.getBoundingClientRect().top,
        scrollX: window.scrollX,
        scrollY: window.scrollY,
    }
}

export function restoreTwitterTimelineScrollAnchor(
    anchor: TwitterTimelineScrollAnchor | null,
    options: { fallbackToScrollPosition?: boolean } = {},
): void {
    if (!anchor || !isTwitterTimelineHost()) {
        return
    }

    const article =
        anchor.tweetId != null ? findTweetArticleById(anchor.tweetId) : null

    if (!article || anchor.top == null) {
        if (options.fallbackToScrollPosition !== false) {
            window.scrollTo(anchor.scrollX, anchor.scrollY)
        }
        return
    }

    const deltaY = article.getBoundingClientRect().top - anchor.top
    if (Math.abs(deltaY) <= RESTORE_SCROLL_TOLERANCE_PX) {
        return
    }

    window.scrollBy({
        top: deltaY,
        left: 0,
        behavior: 'auto',
    })
}

export function scheduleTwitterTimelineScrollAnchorRestore(
    anchor: TwitterTimelineScrollAnchor | null,
): () => void {
    if (!anchor || !isTwitterTimelineHost()) {
        return () => {}
    }

    let isDisposed = false
    let isRestoring = false
    const restore = () => restoreTwitterTimelineScrollAnchor(anchor)
    const restoreFromScrollEvent = () => {
        if (isDisposed || isRestoring) {
            return
        }

        isRestoring = true
        try {
            restore()
        } finally {
            window.setTimeout(() => {
                isRestoring = false
            }, 0)
        }
    }
    const cleanupUserScrollListeners = () => {
        window.removeEventListener('wheel', dispose, true)
        window.removeEventListener('touchstart', dispose, true)
        window.removeEventListener('keydown', handleKeyDown, true)
        window.removeEventListener('mousedown', dispose, true)
    }
    const handleScroll = () => {
        restoreFromScrollEvent()
    }
    const handleKeyDown = (event: KeyboardEvent) => {
        if (USER_SCROLL_KEYS.has(event.key)) {
            dispose()
        }
    }
    const dispose = () => {
        if (isDisposed) {
            return
        }

        isDisposed = true
        window.removeEventListener('scroll', handleScroll, true)
        cleanupUserScrollListeners()
        if (
            frameId != null &&
            typeof window.cancelAnimationFrame === 'function'
        ) {
            window.cancelAnimationFrame(frameId)
        }
        timeoutIds.forEach((timeoutId) => window.clearTimeout(timeoutId))
    }

    const frameId =
        typeof window.requestAnimationFrame === 'function'
            ? window.requestAnimationFrame(restore)
            : null
    const timeoutIds = RESTORE_RETRY_DELAYS_MS.map((delay) =>
        window.setTimeout(restore, delay),
    )
    window.addEventListener('scroll', handleScroll, true)
    window.addEventListener('wheel', dispose, true)
    window.addEventListener('touchstart', dispose, true)
    window.addEventListener('keydown', handleKeyDown, true)
    window.addEventListener('mousedown', dispose, true)

    return dispose
}
