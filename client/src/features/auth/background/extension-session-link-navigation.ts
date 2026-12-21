import type { ExtensionSessionLinkNavigationServiceInterface } from '../services/types'

export interface ExtensionSessionLinkNavigation {
    tabId: number
    url: string
}
type NavigationListener = (navigation: ExtensionSessionLinkNavigation) => void

/**
 * Top-frame navigations, so a signed-out extension picks up a sign-in on the
 * instance's web app. The service worker registers the listeners in its first
 * turn so the navigation that wakes it reaches them; the auth module attaches
 * once it is ready and receives the latest navigation it missed.
 */
class ExtensionSessionLinkNavigationBridge {
    private isInstalled = false
    private listener: NavigationListener | null = null
    private missedNavigation: ExtensionSessionLinkNavigation | null = null
    install(service: ExtensionSessionLinkNavigationServiceInterface): void {
        if (this.isInstalled) {
            return
        }
        const handle = (details: {
            frameId: number
            tabId: number
            url: string
        }) => {
            if (details.frameId !== 0) {
                return
            }
            const navigation = { tabId: details.tabId, url: details.url }
            if (this.listener) {
                this.listener(navigation)
            } else {
                this.missedNavigation = navigation
            }
        }
        this.isInstalled = service.register(handle)
    }
    attach(listener: NavigationListener): (() => void) | null {
        if (!this.isInstalled) {
            return null
        }
        this.listener = listener
        const missedNavigation = this.missedNavigation
        this.missedNavigation = null
        if (missedNavigation) {
            listener(missedNavigation)
        }
        return () => {
            if (this.listener === listener) {
                this.listener = null
            }
        }
    }
}
const extensionSessionLinkNavigationBridge =
    new ExtensionSessionLinkNavigationBridge()
export function setupExtensionSessionLinkNavigation(
    service: ExtensionSessionLinkNavigationServiceInterface,
): void {
    extensionSessionLinkNavigationBridge.install(service)
}
export function attachExtensionSessionLinkNavigationListener(
    listener: NavigationListener,
): (() => void) | null {
    return extensionSessionLinkNavigationBridge.attach(listener)
}
