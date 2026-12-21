// Project-owned iOS 16.4 cancellation support; upstream candidate.
/**
 * A signal that aborts when any of the given signals abort. Use this instead
 * of `AbortSignal.any`, which needs a newer Safari than the iOS 16.4 floor.
 */
export function combineSignals(...signals: AbortSignal[]): AbortSignal {
    const controller = new AbortController()
    for (const signal of signals) {
        if (signal.aborted) {
            controller.abort(signal.reason)
            break
        }
        signal.addEventListener(
            'abort',
            () => controller.abort(signal.reason),
            {
                once: true,
                signal: controller.signal,
            },
        )
    }
    return controller.signal
}
