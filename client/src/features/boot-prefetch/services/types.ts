export type BootPrefetchFailureReporter = (
    error: unknown,
    context: string,
) => void

export type BootPrefetchRequest = {
    /** Names the boot step in diagnostics and error contexts, e.g. `search`. */
    slot: string
    url: string
    onStartOrAdopt?: () => void
    init: RequestInit
}

export interface BootPrefetchServiceInterface {
    /**
     * Before loading the boot script, start tracking foreground requests to
     * these endpoints. A request that has reached the network owns its key.
     */
    trackForegroundRequests(urls: readonly string[]): void
    /**
     * Sends a boot request and keeps its response for an identical foreground
     * request. Skips requests the foreground already started and ignores new
     * prefetches after `close()`.
     */
    prefetch(request: BootPrefetchRequest): void
    /** The adopting fetch over the global fetch. */
    readonly fetch: typeof fetch
    /**
     * Returns a fetch that hands an app request the response of an identical
     * boot request (same method, URL, Authorization header and body) and
     * sends every other request through `next`.
     */
    createFetch(next?: typeof fetch): typeof fetch
    /** Ends boot preparation. Requests already sent stay adoptable. */
    close(): void
    reportFailure(error: unknown, context: string): void
    connectFailureReporter(report: BootPrefetchFailureReporter): void
}
