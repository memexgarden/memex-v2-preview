export const SEARCH_WARM_UP_THROTTLE_MS = 2 * 60 * 1000
let lastDashboardSearchWarmUpAtMs = -Infinity

export function recordDashboardSearchActivity(): void {
    lastDashboardSearchWarmUpAtMs = Date.now()
}

export function listenForDashboardSearchWarmUp(
    isSearchActive: () => boolean,
    warmUpSearch: () => Promise<void>,
): () => void {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
        return () => {}
    }
    const trigger = () => {
        if (
            document.visibilityState === 'hidden' ||
            isSearchActive() ||
            Date.now() - lastDashboardSearchWarmUpAtMs <
                SEARCH_WARM_UP_THROTTLE_MS
        ) {
            return
        }
        recordDashboardSearchActivity()
        void warmUpSearch()
    }
    window.addEventListener('focus', trigger)
    document.addEventListener('visibilitychange', trigger)
    trigger()
    return () => {
        window.removeEventListener('focus', trigger)
        document.removeEventListener('visibilitychange', trigger)
    }
}
