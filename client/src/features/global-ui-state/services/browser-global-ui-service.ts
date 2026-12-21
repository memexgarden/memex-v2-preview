import {
    waitForPageLoad,
    waitForYouTubeTitle,
} from '@/content-script/services/cache/utils/extract-page-metadata'
import type { GlobalUIBrowserServiceInterface } from './types'

const CONTENT_CHANGES_ACTIVITY_EVENTS = [
    'pointerdown',
    'keydown',
    'wheel',
    'scroll',
    'touchstart',
] as const

type WindowWithNativeBridge = Window & {
    ReactNativeWebView?: {
        postMessage?: (message: string) => void
    }
}

export class BrowserGlobalUIService implements GlobalUIBrowserServiceInterface {
    getCurrentPageSourceUrlOverride(): string | null {
        const sourceUrl = document
            .querySelector<HTMLMetaElement>('meta[name="memex-source-url"]')
            ?.content?.trim()

        if (!sourceUrl) {
            return null
        }

        try {
            return new URL(sourceUrl).toString()
        } catch {
            return null
        }
    }

    readonly waitForPageLoad = waitForPageLoad
    readonly waitForYouTubeTitle = waitForYouTubeTitle

    hasWindow(): boolean {
        return typeof window !== 'undefined'
    }

    hasDocument(): boolean {
        return typeof document !== 'undefined'
    }

    getCurrentUrl(): string {
        return window.location.href
    }

    openNewTab(url: string): void {
        window.open(url, '_blank')
    }

    getNativeMessageSender(): ((message: string) => void) | undefined {
        const bridge = (window as WindowWithNativeBridge).ReactNativeWebView
        const postMessage = bridge?.postMessage
        if (typeof postMessage === 'function') {
            return postMessage.bind(bridge)
        }
    }

    listenToWindowEvent(
        eventName: string,
        listener: (event: Event) => void,
    ): () => void {
        window.addEventListener(eventName, listener)
        return () => window.removeEventListener(eventName, listener)
    }

    isDocumentHidden(): boolean {
        return this.hasDocument() && document.visibilityState === 'hidden'
    }

    isDocumentVisibleOrFocused(): boolean {
        return document.visibilityState === 'visible' || document.hasFocus()
    }

    listenToContentChangesActivity(params: {
        onVisibilityChange: () => void
        onUserActivity: () => void
    }): () => void {
        const { onVisibilityChange, onUserActivity } = params
        document.addEventListener('visibilitychange', onVisibilityChange)
        for (const eventName of CONTENT_CHANGES_ACTIVITY_EVENTS) {
            document.addEventListener(eventName, onUserActivity, {
                capture: true,
                passive: true,
            })
        }
        return () => {
            document.removeEventListener('visibilitychange', onVisibilityChange)
            for (const eventName of CONTENT_CHANGES_ACTIVITY_EVENTS) {
                document.removeEventListener(eventName, onUserActivity, {
                    capture: true,
                })
            }
        }
    }

    listenToVisibilityAndFocus(listener: () => void): () => void {
        document.addEventListener('visibilitychange', listener)
        window.addEventListener('focus', listener)
        return () => {
            document.removeEventListener('visibilitychange', listener)
            window.removeEventListener('focus', listener)
        }
    }

    listenToKeydown(listener: (event: KeyboardEvent) => void): () => void {
        document.addEventListener('keydown', listener, true)
        return () => document.removeEventListener('keydown', listener, true)
    }

    addBeforeUnloadListener(
        listener: (event: BeforeUnloadEvent) => void,
    ): void {
        window.addEventListener('beforeunload', listener)
    }

    removeBeforeUnloadListener(
        listener: (event: BeforeUnloadEvent) => void,
    ): void {
        window.removeEventListener('beforeunload', listener)
    }
}
