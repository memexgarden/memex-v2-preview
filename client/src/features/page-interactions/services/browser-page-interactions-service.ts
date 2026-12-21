import type {
    PageInteractionsBrowserServiceInterface,
    PageNavigationListener,
    PageRuntimeMessageListener,
} from './types'

export class BrowserPageInteractionsService implements PageInteractionsBrowserServiceInterface {
    constructor(
        private readonly deps: {
            browser: typeof chrome
            getWindow: () => Window
        },
    ) {}

    getRuntimeId(): string {
        return this.deps.browser.runtime.id
    }

    onRuntimeMessage(listener: PageRuntimeMessageListener): () => void {
        const { runtime } = this.deps.browser
        const event = runtime.onMessage
        const handleMessage: Parameters<typeof event.addListener>[0] = (
            message,
            sender,
            sendResponse,
        ) => listener({ message, sender, sendResponse })
        event?.addListener(handleMessage)
        return () => event?.removeListener(handleMessage)
    }

    onHistoryStateUpdated(listener: PageNavigationListener): () => void {
        const event = this.deps.browser.webNavigation.onHistoryStateUpdated
        event.addListener(listener)
        return () =>
            (
                event as typeof event & chrome.events.Event<typeof listener>
            ).removeListener(listener)
    }

    onNavigationCommitted(listener: PageNavigationListener): () => void {
        const event = this.deps.browser.webNavigation.onCommitted
        event.addListener(listener)
        return () =>
            (
                event as typeof event & chrome.events.Event<typeof listener>
            ).removeListener(listener)
    }

    onTabUpdated(
        listener: Parameters<
            PageInteractionsBrowserServiceInterface['onTabUpdated']
        >[0],
    ): () => void {
        const event = this.deps.browser.tabs.onUpdated
        const handleUpdated: Parameters<typeof event.addListener>[0] = (
            tabId,
            changeInfo,
            tab,
        ) => listener({ tabId, changedUrl: changeInfo.url, url: tab.url })
        event.addListener(handleUpdated)
        return () => event.removeListener(handleUpdated)
    }

    onTabRemoved(listener: (tabId: number) => void): () => void {
        const event = this.deps.browser.tabs.onRemoved
        event.addListener(listener)
        return () => event.removeListener(listener)
    }

    onRepeatingAlarm(
        listener: (name: string) => void,
    ): (() => void) | undefined {
        const alarms = this.deps.browser.alarms
        if (!alarms?.create || !alarms.onAlarm?.addListener) return
        const handleAlarm = (alarm: chrome.alarms.Alarm) => listener(alarm.name)
        alarms.onAlarm.addListener(handleAlarm)
        return () => alarms.onAlarm?.removeListener?.(handleAlarm)
    }

    createRepeatingAlarm(name: string, periodInMinutes: number): void {
        this.deps.browser.alarms.create(name, { periodInMinutes })
    }

    setBadgeText(
        params: Parameters<
            PageInteractionsBrowserServiceInterface['setBadgeText']
        >[0],
    ): Promise<void> {
        return this.deps.browser.action.setBadgeText(params)
    }

    getTab(tabId: number) {
        return this.deps.browser.tabs.get(tabId)
    }

    async getActiveTab() {
        const [tab] = await this.deps.browser.tabs.query({
            active: true,
            currentWindow: true,
        })
        return tab
    }

    createTab(url: string) {
        return this.deps.browser.tabs.create({ url })
    }

    openExtensionPage(path: string): void {
        const { tabs, runtime } = this.deps.browser
        tabs.create({ url: runtime.getURL(path) })
    }

    openWindow(url: string): void {
        this.deps.getWindow().open(url)
    }
}
