import type { Effect } from "effect";

export interface KindleClippingsServiceInterface {
  /** A request that fails or takes too long counts as unreachable. */
  isReachableImageUrl(url: string): Effect.Effect<boolean>;
}
