import type { YoutubeServiceInterface } from "./types";

export class YoutubeService implements YoutubeServiceInterface {
  constructor(private readonly deps: { fetch: typeof globalThis.fetch }) {}

  async fetchChannelAvatar(
    avatarUrl: string,
    signal?: AbortSignal,
  ): Promise<{ bytes: Uint8Array; contentType: string }> {
    const response = await this.deps.fetch(avatarUrl, { signal });
    if (!response.ok) {
      throw new Error(
        `Failed to fetch channel avatar (status ${response.status})`,
      );
    }

    return {
      bytes: new Uint8Array(await response.arrayBuffer()),
      contentType:
        response.headers
          .get("content-type")
          ?.split(";")[0]
          ?.trim()
          .toLowerCase() || "image/jpeg",
    };
  }
}
