import type { NativeLinkingServiceInterface } from './types'

export interface NativeLinkingModule {
    getInitialURL(): Promise<string | null>
    addEventListener(
        type: 'url',
        listener: (event: { url: string }) => void,
    ): { remove(): void }
    openURL(url: string): Promise<unknown>
}

export class NativeLinkingService implements NativeLinkingServiceInterface {
    constructor(private readonly linking: NativeLinkingModule) {}

    getInitialUrl(): Promise<string | null> {
        return this.linking.getInitialURL()
    }

    subscribeToUrls(listener: (url: string) => void): () => void {
        const subscription = this.linking.addEventListener('url', (event) => {
            listener(event.url)
        })
        return () => {
            subscription.remove()
        }
    }

    async openUrl(url: string): Promise<void> {
        await this.linking.openURL(url)
    }
}
