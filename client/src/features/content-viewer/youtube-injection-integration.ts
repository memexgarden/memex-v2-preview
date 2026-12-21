export interface ViewerYoutubeInjectionIntegration {
    sourceUrl: string
    ownerDocument: Document
    ownerWindow: Window
}

let currentViewerYoutubeInjectionIntegration: ViewerYoutubeInjectionIntegration | null =
    null
const listeners = new Set<() => void>()

export function subscribeToViewerYoutubeInjectionIntegration(
    listener: () => void,
): () => void {
    listeners.add(listener)
    return () => {
        listeners.delete(listener)
    }
}

export function registerViewerYoutubeInjectionIntegration(
    integration: ViewerYoutubeInjectionIntegration,
): void {
    currentViewerYoutubeInjectionIntegration = integration
    for (const listener of listeners) listener()
}

export function unregisterViewerYoutubeInjectionIntegration(
    integration: ViewerYoutubeInjectionIntegration,
): void {
    if (currentViewerYoutubeInjectionIntegration === integration) {
        currentViewerYoutubeInjectionIntegration = null
        for (const listener of listeners) listener()
    }
}

export function getCurrentViewerYoutubeInjectionIntegration(): ViewerYoutubeInjectionIntegration | null {
    return currentViewerYoutubeInjectionIntegration
}
