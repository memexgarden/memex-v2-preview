import type { SvgRendererServiceInterface } from "./types";

export class SvgRendererService implements SvgRendererServiceInterface {
  async fetchSvg(url: string, signal: AbortSignal): Promise<string> {
    signal.throwIfAborted();
    const response = await fetch(url, { signal });
    if (signal.aborted || !response.ok) {
      // A transport can still return headers after cancellation.
      void response.body?.cancel().catch(() => undefined);
      signal.throwIfAborted();
      throw new Error(`Failed to load SVG: ${response.statusText}`);
    }

    return response.text();
  }
}
