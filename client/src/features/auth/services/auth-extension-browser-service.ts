import type {
    AuthBrowserTabMethod,
    AuthBrowserWindow,
    AuthExtensionBrowserServiceInterface,
} from './types'

export class AuthExtensionBrowserService implements AuthExtensionBrowserServiceInterface {
    constructor(
        private readonly browser: typeof chrome,
        readonly ensureOffscreenRuntime: () => Promise<void>,
    ) {}

    hasTabs(): boolean {
        return Boolean(this.browser.tabs)
    }

    hasTabMethod(method: AuthBrowserTabMethod): boolean {
        return Boolean(this.browser.tabs[method])
    }

    createTab(params: { url: string; active?: boolean }) {
        return this.browser.tabs.create(params)
    }

    queryTabs() {
        return this.browser.tabs.query({})
    }

    getTab(tabId: number) {
        return this.browser.tabs.get(tabId)
    }

    updateTab(tabId: number, params: { url?: string; active?: boolean }) {
        return this.browser.tabs.update(tabId, params)
    }

    removeTab(tabId: number) {
        return this.browser.tabs.remove(tabId)
    }

    hasWindowUpdate(): boolean {
        return Boolean(this.browser.windows?.update)
    }

    updateWindow(
        windowId: number,
        params: { focused: boolean; drawAttention?: boolean },
    ) {
        return this.browser.windows.update(windowId, params)
    }

    hasWindowOpenedEvent(): boolean {
        return Boolean(this.browser.windows?.onCreated)
    }

    addWindowOpenedListener(
        listener: (window: AuthBrowserWindow) => void,
    ): void {
        this.browser.windows.onCreated.addListener(listener)
    }

    removeWindowOpenedListener(
        listener: (window: AuthBrowserWindow) => void,
    ): void {
        const windows = this.browser.windows
        if (windows) {
            // chrome-types uses the addListener signature as the callback type.
            const onCreated = windows.onCreated as typeof windows.onCreated &
                Pick<chrome.events.Event<typeof listener>, 'removeListener'>
            onCreated.removeListener(listener)
        }
    }

    hasCompletedNavigationEvent(): boolean {
        return Boolean(this.browser.webNavigation?.onCompleted)
    }
}
