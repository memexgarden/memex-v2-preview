import { Effect } from "effect";
import { readEffect } from "../../core/utils/read-effect";
import type { YoutubeServiceInterface } from "./types";

export class YoutubeService implements YoutubeServiceInterface {
  constructor(private readonly deps: { fetch: typeof globalThis.fetch }) {}

  fetchChannelAvatar(
    avatarUrl: string,
  ): ReturnType<YoutubeServiceInterface["fetchChannelAvatar"]> {
    // One step, so that one signal covers the headers and the body.
    return readEffect(async (signal) => {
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
    }).pipe(Effect.timeout("10 seconds"));
  }
}
