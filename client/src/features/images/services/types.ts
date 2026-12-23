import type { Effect } from "effect";
import type { ImageRenderProfileId } from "@app/common/features/image-support/utils/image-url";

export interface ImageHttpFetchResult {
  bytesBase64: string;
  mimeType: string;
}

export interface ImageHttpServiceInterface {
  getFetchUrl(url: string, profile?: ImageRenderProfileId): string;
  assertCacheAccess(url: string): Effect.Effect<void, unknown>;
  fetchImage(url: string): Effect.Effect<ImageHttpFetchResult, unknown>;
}
