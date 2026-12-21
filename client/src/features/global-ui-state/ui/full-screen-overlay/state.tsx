import { useSyncExternalStore } from 'react'

export type FullScreenOverlayState = {
    type: string
    props?: Record<string, unknown>
    portalContainer?: 'shadow-root' | 'document-body'
    isClickThrough?: boolean
    dismissible?: boolean
    closing?: boolean
    lockScroll?: boolean
} | null

export interface FullScreenOverlayStoreContract {
    getSnapshot(): FullScreenOverlayState
    subscribe(listener: () => void): () => void
}

export function useFullScreenOverlayState(
    store: FullScreenOverlayStoreContract,
): FullScreenOverlayState {
    return useSyncExternalStore(
        store.subscribe,
        store.getSnapshot,
        store.getSnapshot,
    )
}
