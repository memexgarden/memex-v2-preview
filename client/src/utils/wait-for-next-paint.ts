/**
 * Resolves after the browser painted the next frame: an animation frame, then
 * a task. Resolves at once when the signal aborts.
 */
export function waitForNextPaint(signal: AbortSignal): Promise<void> {
    if (signal.aborted) {
        return Promise.resolve()
    }

    return new Promise<void>((resolve) => {
        let frame: number | undefined
        let timer: ReturnType<typeof setTimeout> | undefined
        const finish = () => {
            if (frame != null) {
                window.cancelAnimationFrame(frame)
            }
            if (timer != null) {
                clearTimeout(timer)
            }
            signal.removeEventListener('abort', finish)
            resolve()
        }
        signal.addEventListener('abort', finish, { once: true })
        if (
            typeof window === 'undefined' ||
            typeof window.requestAnimationFrame !== 'function'
        ) {
            timer = setTimeout(finish, 0)
        } else {
            frame = window.requestAnimationFrame(() => {
                timer = setTimeout(finish, 0)
            })
        }
    })
}
