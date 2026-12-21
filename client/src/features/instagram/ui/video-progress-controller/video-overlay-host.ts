export function resolveVideoOverlayHost(video: HTMLVideoElement): HTMLElement {
    const article = video.closest('article')
    if (article instanceof HTMLElement) {
        return article
    }

    const mediaLink = video.closest('a[href*="/reels/"], a[href*="/p/"]')
    if (mediaLink instanceof HTMLElement) {
        return mediaLink
    }

    const videoRect = video.getBoundingClientRect()
    let current = video.parentElement
    let best = video.parentElement
    let nativePlayerHost: HTMLElement | null = null

    for (let depth = 0; depth < 10 && current; depth++) {
        const rect = current.getBoundingClientRect()
        const containsVideo =
            rect.width >= videoRect.width && rect.height >= videoRect.height
        const closeToVideoFrame =
            rect.width <= videoRect.width * 1.5 &&
            rect.height <= videoRect.height * 1.5

        if (
            nativePlayerHost == null &&
            containsVideo &&
            current.querySelector('[aria-label="Video player"][role="group"]')
        ) {
            nativePlayerHost = current
        }

        if (containsVideo && closeToVideoFrame) {
            best = current
        }

        current = current.parentElement
    }

    if (nativePlayerHost) {
        return nativePlayerHost
    }

    return best?.parentElement ?? best ?? video.parentElement ?? document.body
}
