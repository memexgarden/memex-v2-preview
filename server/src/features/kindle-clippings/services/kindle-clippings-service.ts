import type { KindleClippingsServiceInterface } from "../types";

const COVER_REACHABILITY_TIMEOUT_MS = 4000;

export class KindleClippingsService implements KindleClippingsServiceInterface {
  constructor(private readonly deps: { fetch: typeof globalThis.fetch }) {}

  async isReachableImageUrl(url: string): Promise<boolean> {
    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      COVER_REACHABILITY_TIMEOUT_MS,
    );

    try {
      const headResponse = await this.deps.fetch(url, {
        method: "HEAD",
        signal: controller.signal,
      });
      if (this.isImageResponse(headResponse)) {
        return true;
      }
      if (headResponse.status !== 405) {
        return false;
      }

      const getResponse = await this.deps.fetch(url, {
        headers: { Range: "bytes=0-0" },
        signal: controller.signal,
      });
      return this.isImageResponse(getResponse);
    } catch {
      return false;
    } finally {
      clearTimeout(timeout);
    }
  }

  private isImageResponse(response: Response): boolean {
    return (
      response.ok &&
      (response.headers.get("content-type")?.startsWith("image/") ?? false)
    );
  }
}
