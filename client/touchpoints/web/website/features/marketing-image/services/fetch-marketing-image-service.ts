import type { MarketingImageServiceInterface } from '../types'

export class FetchMarketingImageService implements MarketingImageServiceInterface {
    constructor(private readonly fetch: typeof globalThis.fetch) {}

    fetchImage(url: string): Promise<Response> {
        return this.fetch(url)
    }
}
