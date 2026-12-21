import { sleep } from '@/utils/sleep'

export function waitForPageLoad(): Promise<void> {
    return new Promise((resolve) => {
        if (
            document.readyState === 'complete' ||
            document.readyState === 'interactive'
        ) {
            resolve()
            return
        }

        const onReady = () => {
            if (
                document.readyState === 'complete' ||
                document.readyState === 'interactive'
            ) {
                document.removeEventListener('DOMContentLoaded', onReady)
                window.removeEventListener('load', onReady)
                resolve()
            }
        }

        document.addEventListener('DOMContentLoaded', onReady)
        window.addEventListener('load', onReady)
    })
}

export async function waitForYouTubeTitle(
    previousVideoTitle?: string,
): Promise<string> {
    let newTitle = previousVideoTitle
    let originalTitle = previousVideoTitle
    newTitle = previousVideoTitle?.replace(' - YouTube', '')
    if (previousVideoTitle === 'YouTube') {
        previousVideoTitle = ''
    }

    const extractFromEvent = (event: Event): string | undefined => {
        return (
            event as CustomEvent<{
                response?: {
                    playerResponse?: { videoDetails?: { title?: string } }
                }
            }>
        ).detail?.response?.playerResponse?.videoDetails?.title?.replace(
            ' - YouTube',
            '',
        )
    }

    const extractFromDom = (): string | undefined => {
        const candidates = [
            '#title h1',
            'h1.title',
            'h1.ytd-watch-metadata',
            'h1.ytd-watch-metadata yt-formatted-string',
            'yt-formatted-string.ytd-watch-metadata',
        ]

        for (const selector of candidates) {
            const element = document.querySelector(selector)
            const text = element?.textContent?.trim()
            if (text?.length) {
                return text
            }
        }

        return undefined
    }

    const isNewTitle = (title: string | undefined): title is string => {
        if (!title?.trim()?.length) {
            return false
        }

        const title1 = title.replace(' - YouTube', '')
        const title2 = (previousVideoTitle || '').replace(' - YouTube', '')
        const isNewTitle =
            (title1 !== title2 &&
                title2 !== originalTitle?.replace(' - YouTube', '')) ||
            (document.title !== 'YouTube' && title1 !== title2)
        return isNewTitle
    }

    return new Promise<string>((resolve) => {
        let resolved = false
        let lastPolledTitle = document.title
        let observer: MutationObserver | undefined
        let pollIntervalId: number | undefined
        let timeoutId: number | undefined

        const cleanup = () => {
            document.removeEventListener('yt-navigate-finish', onNavigateFinish)
            observer?.disconnect()
            if (pollIntervalId != null) {
                window.clearInterval(pollIntervalId)
            }
            if (timeoutId != null) {
                window.clearTimeout(timeoutId)
            }
        }

        const resolveOnce = (title: string) => {
            if (resolved) {
                return
            }
            resolved = true
            cleanup()
            const cleanedTitle = title.replace(' - YouTube', '')
            if (cleanedTitle === 'YouTube') {
                resolve(previousVideoTitle || 'YouTube')
            } else {
                resolve(title)
            }
        }

        const tryResolve = (candidate: string | undefined) => {
            if (isNewTitle(candidate)) {
                resolveOnce(candidate)
            }
        }

        const onNavigateFinish = (event: Event) => {
            tryResolve(extractFromEvent(event))
            tryResolve(extractFromDom())
            tryResolve(document.title.replace(' - YouTube', ''))
        }

        document.addEventListener('yt-navigate-finish', onNavigateFinish)

        const titleElement =
            (document.querySelector('#title h1') ??
                document.querySelector('h1.ytd-watch-metadata') ??
                document.querySelector('h1.title')) ||
            undefined

        if (titleElement) {
            observer = new MutationObserver(() => {
                tryResolve(extractFromDom())
            })
            observer.observe(titleElement, {
                subtree: true,
                childList: true,
                characterData: true,
            })
        }

        pollIntervalId = window.setInterval(() => {
            lastPolledTitle = document.title
            tryResolve(lastPolledTitle)
        }, 100)

        timeoutId = window.setTimeout(() => {
            resolveOnce(lastPolledTitle || document.title)
        }, 10_000)

        tryResolve(extractFromDom())
        tryResolve(document.title)
    })
}

export async function waitForTwitterTitle(): Promise<string> {
    while (document.title === 'X' || document.title === 'Profile / X') {
        await sleep(50)
    }
    return document.title
}

export async function waitForYouTubeMetadata(): Promise<string | undefined> {
    let initialText = document
        .querySelector('#attributed-snippet-text')
        ?.textContent?.trim()
    await sleep(50)
    for (let i = 0; i < 3; i++) {
        const element = document.querySelector('#attributed-snippet-text')
        const text = element?.textContent?.trim()
        if (text && text !== initialText) {
            return text
        }
        await sleep(1000)
    }
    return undefined
}
