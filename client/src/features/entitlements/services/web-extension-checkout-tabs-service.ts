import type {
    CheckoutTab,
    CheckoutTabsServiceInterface,
    CheckoutTabUpdateListener,
} from './types'

export class WebExtensionCheckoutTabsService implements CheckoutTabsServiceInterface {
    constructor(private readonly tabs: typeof chrome.tabs) {}

    open(url: string): Promise<CheckoutTab> {
        return this.tabs.create({ url })
    }

    close(tabId: number): Promise<void> {
        return this.tabs.remove(tabId)
    }

    activate(tabId: number): Promise<CheckoutTab | undefined> {
        return this.tabs.update(tabId, { active: true })
    }

    findByUrl(url: string): Promise<CheckoutTab[]> {
        return this.tabs.query({ url })
    }

    addUpdateListener(listener: CheckoutTabUpdateListener): void {
        this.tabs.onUpdated.addListener(listener)
    }

    removeUpdateListener(listener: CheckoutTabUpdateListener): void {
        this.tabs.onUpdated.removeListener(listener)
    }
}
