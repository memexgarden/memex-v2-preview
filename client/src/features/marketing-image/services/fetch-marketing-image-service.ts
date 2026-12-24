import type { MarketingImageServiceInterface } from "../types";

export class FetchMarketingImageService implements MarketingImageServiceInterface {
  constructor(private readonly deps: { fetch: typeof globalThis.fetch }) {}

  fetchImage(url: string, signal: AbortSignal): Promise<Response> {
    return this.deps.fetch(url, { signal });
  }
}
