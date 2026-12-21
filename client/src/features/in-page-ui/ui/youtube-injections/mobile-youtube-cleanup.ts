export const MOBILE_YOUTUBE_CLEANUP_RETRY_INTERVAL_MS = 50
export const MOBILE_YOUTUBE_CLEANUP_RETRY_TIMEOUT_MS = 10_000

const MOBILE_YOUTUBE_CLEANUP_STABLE_PASSES = 3

type MobileYoutubeCleanupTask = {
    name: string
    run: () => boolean
}

export type MobileYoutubeChromeCleanupHandle = {
    ready: Promise<void>
    cancel: () => void
}

type StartMobileYoutubeChromeCleanupParams = {
    document: Document
    window: Window
    isCurrent?: () => boolean
    retryIntervalMs?: number
    retryTimeoutMs?: number
}

const createMobileYoutubeCleanupTasks = (
    document: Document,
): MobileYoutubeCleanupTask[] => {
    const getYoutubeApp = () => {
        const youtubeApp = document.querySelector('#app')
        return youtubeApp instanceof HTMLElement ? youtubeApp : null
    }

    return [
        {
            name: 'youtube-app-frame',
            run: () => {
                const youtubeApp = getYoutubeApp()
                if (!youtubeApp) {
                    return true
                }

                youtubeApp.style.position = 'relative'
                youtubeApp.style.zIndex = '3'
                return true
            },
        },
        ...[
            'ytm-mobile-topbar-renderer#header-bar',
            '.mobile-topbar-header-background',
            '.page-container',
        ].map((selector) => ({
            name: `remove:${selector}`,
            run: () => {
                const youtubeApp = getYoutubeApp()
                if (!youtubeApp) {
                    return true
                }

                for (const element of Array.from(
                    youtubeApp.querySelectorAll(selector),
                )) {
                    element.remove()
                }

                return youtubeApp.querySelector(selector) == null
            },
        })),
        {
            name: 'sticky-player-app',
            run: () => {
                const stickyPlayerApp = document.querySelector(
                    'ytm-app.sticky-player',
                )
                if (!(stickyPlayerApp instanceof HTMLElement)) {
                    return true
                }

                stickyPlayerApp.style.paddingTop = '0'
                return true
            },
        },
        {
            name: 'sticky-player-container',
            run: () => {
                const stickyPlayerContainer = document.querySelector(
                    '.player-container.sticky-player',
                )
                if (!(stickyPlayerContainer instanceof HTMLElement)) {
                    return true
                }

                stickyPlayerContainer.style.position = 'relative'
                stickyPlayerContainer.style.setProperty('top', '0', 'important')
                stickyPlayerContainer.style.zIndex = '2'
                return true
            },
        },
    ]
}

export const startMobileYoutubeChromeCleanup = ({
    document,
    window,
    isCurrent = () => true,
    retryIntervalMs = MOBILE_YOUTUBE_CLEANUP_RETRY_INTERVAL_MS,
    retryTimeoutMs = MOBILE_YOUTUBE_CLEANUP_RETRY_TIMEOUT_MS,
}: StartMobileYoutubeChromeCleanupParams): MobileYoutubeChromeCleanupHandle => {
    const tasks = createMobileYoutubeCleanupTasks(document)
    const timers = new Set<number>()
    let didCancel = false
    let resolveReady!: () => void

    const clearTimer = (timer: number) => {
        window.clearTimeout(timer)
        window.clearInterval(timer)
        timers.delete(timer)
    }

    const cancel = () => {
        didCancel = true
        for (const timer of timers) {
            window.clearTimeout(timer)
            window.clearInterval(timer)
        }
        timers.clear()
        resolveReady()
    }

    const ready = new Promise<void>((resolve) => {
        resolveReady = resolve
        if (tasks.length === 0) {
            resolve()
            return
        }

        const pendingTaskNames = new Set(tasks.map((task) => task.name))
        const markReady = (taskName: string) => {
            pendingTaskNames.delete(taskName)
            if (pendingTaskNames.size === 0) {
                resolve()
            }
        }

        for (const task of tasks) {
            let stableCleanPasses = 0
            let isReady = false

            const markTaskReady = () => {
                if (isReady) {
                    return
                }

                isReady = true
                markReady(task.name)
            }

            const runTask = () => {
                if (didCancel) {
                    markTaskReady()
                    return
                }

                if (!isCurrent()) {
                    markTaskReady()
                    return
                }

                try {
                    stableCleanPasses = task.run() ? stableCleanPasses + 1 : 0

                    if (
                        stableCleanPasses >=
                        MOBILE_YOUTUBE_CLEANUP_STABLE_PASSES
                    ) {
                        markTaskReady()
                    }
                } catch {
                    stableCleanPasses = 0
                }
            }

            const intervalId = window.setInterval(runTask, retryIntervalMs)
            const timeoutId = window.setTimeout(() => {
                clearTimer(intervalId)
                clearTimer(timeoutId)
                markTaskReady()
            }, retryTimeoutMs)

            timers.add(intervalId)
            timers.add(timeoutId)
            runTask()
        }
    })

    return { ready, cancel }
}
