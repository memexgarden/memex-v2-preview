export function scheduleAfterIdle(
    task: () => void,
    timeoutMs: number | null = 250,
): () => void {
    if (typeof window === 'undefined') {
        return () => {}
    }
    const idleWindow = window as Window & {
        requestIdleCallback?: (
            callback: () => void,
            options?: { timeout: number },
        ) => number
        cancelIdleCallback?: (id: number) => void
    }
    if (typeof idleWindow.requestIdleCallback === 'function') {
        const idleId = idleWindow.requestIdleCallback(
            task,
            timeoutMs == null ? undefined : { timeout: timeoutMs },
        )
        return () => {
            idleWindow.cancelIdleCallback?.(idleId)
        }
    }
    const timerId = window.setTimeout(task, 0)
    return () => {
        window.clearTimeout(timerId)
    }
}
