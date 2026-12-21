export function installBlockedUrlRecovery(params: {
    shouldRunOnUrl(url: string): boolean
    resume(): void
}): () => void {
    const originalPushState = window.history.pushState.bind(window.history)
    const originalReplaceState = window.history.replaceState.bind(
        window.history,
    )
    let previousObservedUrl = window.location.href
    let disposed = false

    const cleanup = () => {
        if (disposed) {
            return
        }
        disposed = true
        window.history.pushState = originalPushState
        window.history.replaceState = originalReplaceState
        window.removeEventListener('popstate', handleLocationChange)
        window.removeEventListener('hashchange', handleLocationChange)
    }

    const handleLocationChange = () => {
        const nextUrl = window.location.href
        if (nextUrl === previousObservedUrl) {
            return
        }
        previousObservedUrl = nextUrl

        if (!params.shouldRunOnUrl(nextUrl)) {
            return
        }

        cleanup()
        params.resume()
    }

    window.history.pushState = ((...args: Parameters<History['pushState']>) => {
        originalPushState(...args)
        handleLocationChange()
    }) as History['pushState']
    window.history.replaceState = ((
        ...args: Parameters<History['replaceState']>
    ) => {
        originalReplaceState(...args)
        handleLocationChange()
    }) as History['replaceState']
    window.addEventListener('popstate', handleLocationChange)
    window.addEventListener('hashchange', handleLocationChange)

    return cleanup
}
