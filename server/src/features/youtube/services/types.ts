import type { Effect } from "effect";

export interface YoutubeServiceInterface {
  fetchChannelAvatar(
    avatarUrl: string,
  ): Effect.Effect<{ bytes: Uint8Array; contentType: string }, unknown>;
}
