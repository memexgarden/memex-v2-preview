import type { ExtensionUpdateServiceInterface } from './types'

export class ChromeExtensionUpdateService implements ExtensionUpdateServiceInterface {
    constructor(
        private readonly api: Pick<
            typeof chrome,
            'action' | 'alarms' | 'runtime' | 'tabs'
        >,
    ) {}

    getExtensionVersion(): string {
        return this.api.runtime.getManifest().version
    }

    canRequestUpdate(): boolean {
        return Boolean(this.api.runtime.requestUpdateCheck)
    }

    requestUpdate(): Promise<unknown> {
        return this.api.runtime.requestUpdateCheck()
    }

    setBadgeText(text: string): Promise<void> {
        return this.api.action.setBadgeText({ text })
    }

    setTitle(title: string): Promise<void> {
        return this.api.action.setTitle({ title })
    }

    openExtensionPage(path: string): Promise<unknown> {
        return this.api.tabs.create({ url: this.api.runtime.getURL(path) })
    }

    async isExtensionPageOpen(path: string): Promise<boolean> {
        const url = this.api.runtime.getURL(path)
        const tabs = await this.api.tabs.query({})
        return tabs.some((tab) => tab.url?.startsWith(url) === true)
    }

    createAlarm(params: {
        name: string
        delayInMinutes?: number
        periodInMinutes: number
    }): Promise<void> {
        const { name, ...timing } = params
        return this.api.alarms.create(name, timing)
    }

    clearAlarm(name: string): Promise<boolean> {
        return this.api.alarms.clear(name)
    }

    onAlarm(listener: (name: string) => void): void {
        this.api.alarms.onAlarm.addListener((alarm) => listener(alarm.name))
    }

    onUpdateAvailable(listener: () => void): void {
        this.api.runtime.onUpdateAvailable.addListener(listener)
    }

    reload(): void {
        this.api.runtime.reload()
    }
}
