export interface WebExtensionNavigationServiceInterface {
    getRuntimeUrl(path: string): string
    openTab(url: string): Promise<void>
}

export class WebExtensionNavigationService implements WebExtensionNavigationServiceInterface {
    constructor(
        private readonly deps: {
            runtime: Pick<typeof chrome.runtime, 'getURL'>
            tabs: Pick<typeof chrome.tabs, 'create'>
        },
    ) {}

    getRuntimeUrl(path: string): string {
        return this.deps.runtime.getURL(path)
    }

    async openTab(url: string): Promise<void> {
        await this.deps.tabs.create({ url })
    }
}
