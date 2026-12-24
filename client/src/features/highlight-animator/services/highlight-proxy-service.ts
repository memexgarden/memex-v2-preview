import type { HighlightProxyServiceInterface } from "./types";

export class HighlightProxyService implements HighlightProxyServiceInterface {
  constructor(private readonly deps: { fetch: typeof globalThis.fetch }) {}

  fetchResource(url: string, signal?: AbortSignal): Promise<Response> {
    return this.deps.fetch(url, { signal });
  }
  fetchFrameHtml(url: string, signal: AbortSignal): Promise<Response> {
    return this.deps.fetch(url, {
      signal,
    });
  }
}
