export function isYoutubeHost(): boolean {
    if (typeof window === 'undefined') {
        return false
    }
    const hostname = window.location.hostname
    return hostname === 'youtube.com' || hostname.endsWith('.youtube.com')
}

export function collectOrderedNativeVideos(): HTMLVideoElement[] {
    const ordered: HTMLVideoElement[] = []
    const seen = new Set<HTMLVideoElement>()
    const addVideo = (video: Element | null) => {
        if (
            video instanceof HTMLVideoElement &&
            video.isConnected &&
            !seen.has(video)
        ) {
            seen.add(video)
            ordered.push(video)
        }
    }

    if (isYoutubeHost()) {
        const isShorts = window.location.pathname.startsWith('/shorts/')
        const preferredSelectors = isShorts
            ? [
                  '#shorts-player video.html5-main-video',
                  '#shorts-player video',
                  '#movie_player video.html5-main-video',
                  '#movie_player video',
              ]
            : [
                  '#movie_player video.html5-main-video',
                  '#movie_player video',
                  'ytd-watch-flexy video.html5-main-video',
                  'ytd-watch-flexy video',
              ]
        for (const selector of preferredSelectors) {
            addVideo(document.querySelector(selector))
        }
    }

    for (const video of Array.from(document.querySelectorAll('video'))) {
        addVideo(video)
    }

    return ordered
}
