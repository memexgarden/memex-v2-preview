export function syncYoutubeSessionPlaybackRate(rate: number): void {
    try {
        const storageKey = 'yt-player-playback-rate'
        const clampedRate = Math.min(2, Math.max(0.25, rate))
        const existingRaw = window.sessionStorage.getItem(storageKey)
        const existingParsed = existingRaw ? JSON.parse(existingRaw) : null
        const nextPayload =
            existingParsed && typeof existingParsed === 'object'
                ? {
                      ...existingParsed,
                      data: String(clampedRate),
                      creation: Date.now(),
                  }
                : {
                      data: String(clampedRate),
                      creation: Date.now(),
                  }
        window.sessionStorage.setItem(storageKey, JSON.stringify(nextPayload))
    } catch {
        // Ignore storage errors in restricted contexts.
    }
}
