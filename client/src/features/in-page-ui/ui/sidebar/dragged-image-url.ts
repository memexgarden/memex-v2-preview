export function getImageUrlFromDragEvent(event: DragEvent): string | null {
    const dataTransfer = event.dataTransfer
    const uriList = dataTransfer?.getData('text/uri-list')?.trim()
    if (uriList) {
        return (
            uriList
                .split('\n')
                .find((line) => line.trim() && !line.startsWith('#'))
                ?.trim() ?? null
        )
    }

    const plainText = dataTransfer?.getData('text/plain')?.trim()
    if (plainText) {
        return plainText
    }

    const path = event.composedPath?.() ?? []
    const imageElement = path.find(
        (node): node is HTMLImageElement => node instanceof HTMLImageElement,
    )
    if (imageElement) {
        return imageElement.currentSrc || imageElement.src || null
    }

    if (event.target instanceof HTMLImageElement) {
        return event.target.currentSrc || event.target.src || null
    }

    return null
}
