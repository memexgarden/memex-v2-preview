import type { ExtensionSessionLinkNavigationServiceInterface } from './types'

export class ExtensionSessionLinkNavigationService implements ExtensionSessionLinkNavigationServiceInterface {
    constructor(private readonly navigation: typeof chrome.webNavigation) {}

    register(
        listener: (details: {
            frameId: number
            tabId: number
            url: string
        }) => void,
    ): boolean {
        if (!this.navigation) {
            return false
        }
        const filter = { url: [{ schemes: ['http', 'https'] }] }
        this.navigation.onCompleted.addListener(listener, filter)
        // Signing in on the web app routes within the page.
        this.navigation.onHistoryStateUpdated.addListener(listener, filter)
        return true
    }
}
