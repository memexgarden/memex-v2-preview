import type { TwitterVideoSummaryAssetServiceInterface } from "../types";

export interface TwitterVideoSummaryAssetServiceDeps {
  fetch: typeof fetch;
}

export class TwitterVideoSummaryAssetService implements TwitterVideoSummaryAssetServiceInterface {
  constructor(private readonly deps: TwitterVideoSummaryAssetServiceDeps) {}

  async fetchSvg(url: string, signal?: AbortSignal): Promise<string> {
    signal?.throwIfAborted();
    const response = await this.deps.fetch(url, { signal });
    if (signal?.aborted || !response.ok) {
      void response.body?.cancel().catch(() => undefined);
      signal?.throwIfAborted();
    }
    if (!response.ok) {
      throw new Error(
        `Failed to load Twitter video summary asset: ${response.status} ${response.statusText}`,
      );
    }

    return response.text();
  }
}
