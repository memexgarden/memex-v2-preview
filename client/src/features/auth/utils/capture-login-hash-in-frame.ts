const POLL_INTERVAL_MS = 50
const TIMEOUT_MS = 30_000

/**
 * Runs a subscription login's authorize redirects in a hidden frame and
 * returns the `#<provider>_login=…` hash that the provider runtime sends back
 * to this origin. The outer page stays in place. The poller removes the frame
 * when it detects the callback hash.
 */
export function captureLoginHashInFrame(params: {
    url: string
    hashKey: string
    signal?: AbortSignal
}): Promise<string> {
    return new Promise((resolve, reject) => {
        const frame = document.createElement('iframe')
        frame.setAttribute('aria-hidden', 'true')
        frame.tabIndex = -1
        frame.style.display = 'none'
        let pollTimer: ReturnType<typeof setInterval> | undefined
        let timeoutTimer: ReturnType<typeof setTimeout> | undefined
        const finish = (error: Error | null, hash?: string) => {
            clearInterval(pollTimer)
            clearTimeout(timeoutTimer)
            params.signal?.removeEventListener('abort', onAbort)
            frame.remove()
            if (error) reject(error)
            else resolve(hash!)
        }
        const onAbort = () => finish(new Error('Sign-in was cancelled'))
        /** The hash once the frame is back on this origin, or the error it landed with. */
        const readFrame = (): { hash: string } | { error: string } | null => {
            let location: Location | undefined
            try {
                // Reading the hash throws while the frame is on another origin.
                location = frame.contentWindow?.location
                if (!location || location.href === 'about:blank') return null
                if (
                    new URLSearchParams(location.hash.slice(1)).has(
                        params.hashKey,
                    )
                ) {
                    return { hash: location.hash }
                }
            } catch {
                return null
            }
            const search = new URLSearchParams(location.search)
            const hash = new URLSearchParams(location.hash.slice(1))
            const error =
                search.get('error_description') ||
                search.get('error') ||
                hash.get('error_description') ||
                hash.get('error')
            return error ? { error } : null
        }
        if (params.signal?.aborted) {
            reject(new Error('Sign-in was cancelled'))
            return
        }
        params.signal?.addEventListener('abort', onAbort)
        pollTimer = setInterval(() => {
            const result = readFrame()
            if (!result) return
            if ('hash' in result) finish(null, result.hash)
            else finish(new Error(result.error))
        }, POLL_INTERVAL_MS)
        timeoutTimer = setTimeout(
            () =>
                finish(
                    new Error(
                        'Sign-in took too long to start. Please try again.',
                    ),
                ),
            TIMEOUT_MS,
        )
        frame.src = params.url
        document.body.appendChild(frame)
    })
}
