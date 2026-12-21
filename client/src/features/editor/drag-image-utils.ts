const BACKGROUND_IMAGE_URL_PATTERN = /url\(['"]?([^'"]+)['"]?\)/

export const MEMEX_IN_PAGE_UI_HOST_ID = 'memex-in-page-ui-host'

export const extractImageUrlFromElement = (
    element: Element | null,
): string | undefined => {
    if (!element) {
        return undefined
    }

    const imageElement = element.closest('img')
    if (imageElement instanceof HTMLImageElement) {
        return imageElement.currentSrc || imageElement.src || undefined
    }

    const descendantImage = element.querySelector('img')
    if (descendantImage instanceof HTMLImageElement) {
        return descendantImage.currentSrc || descendantImage.src || undefined
    }

    if (!(element instanceof HTMLElement)) {
        return undefined
    }

    const backgroundImage = window.getComputedStyle(element).backgroundImage
    const urlMatch = backgroundImage.match(BACKGROUND_IMAGE_URL_PATTERN)

    return urlMatch?.[1]
}

export const isDragFromMemexUi = (
    event: DragEvent,
    shadowHost: HTMLElement | null,
): boolean => {
    if (!shadowHost) {
        return false
    }

    return event.composedPath().includes(shadowHost)
}
