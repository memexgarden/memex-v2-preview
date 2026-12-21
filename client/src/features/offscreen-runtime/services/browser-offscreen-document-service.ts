import type { OffscreenDocumentServiceInterface } from '../types'

export class BrowserOffscreenDocumentService implements OffscreenDocumentServiceInterface {
    constructor(
        private readonly browser: Pick<typeof chrome, 'runtime' | 'offscreen'>,
    ) {}

    isSupported(): boolean {
        return Boolean(this.browser.offscreen)
    }

    getRuntimeUrl(path: string): string {
        return this.browser.runtime.getURL(path)
    }

    async getOffscreenDocumentUrls(): Promise<string[]> {
        const clientsApi = (
            globalThis as typeof globalThis & { clients?: Clients }
        ).clients
        if (!clientsApi) {
            return []
        }
        const extensionOrigin = this.getRuntimeUrl('').replace(/\/$/, '')
        return (await clientsApi.matchAll())
            .filter((client) =>
                client.url.startsWith(`${extensionOrigin}/offscreen-`),
            )
            .map((client) => client.url)
    }

    async createDocument(path: string): Promise<void> {
        await this.browser.offscreen.createDocument({
            url: path,
            reasons: ['DOM_PARSER', 'DOM_SCRAPING'],
            justification:
                'Run extension DOM rendering and authentication services',
        })
    }
}
