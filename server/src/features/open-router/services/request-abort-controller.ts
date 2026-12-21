export const DEFAULT_OPEN_ROUTER_REQUEST_TIMEOUT_MS = 180_000

export function createRequestAbortController(
    signal: AbortSignal | undefined,
    requestTimeoutMs: number | undefined,
): {
    signal: AbortSignal
    cleanup: () => void
} {
    const controller = new AbortController()
    const timeoutMs = requestTimeoutMs ?? DEFAULT_OPEN_ROUTER_REQUEST_TIMEOUT_MS
    const timeoutHandle = setTimeout(() => {
        controller.abort(
            new Error(`OpenRouter request timed out after ${timeoutMs}ms`),
        )
    }, timeoutMs)

    const abortFromParent = () => {
        controller.abort(signal?.reason)
    }

    if (signal?.aborted) {
        abortFromParent()
    } else {
        signal?.addEventListener('abort', abortFromParent, { once: true })
    }

    return {
        signal: controller.signal,
        cleanup: () => {
            clearTimeout(timeoutHandle)
            signal?.removeEventListener('abort', abortFromParent)
        },
    }
}
