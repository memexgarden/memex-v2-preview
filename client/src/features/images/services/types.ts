import type { ImageRenderProfileId } from "@app/common/features/image-support/utils/image-url";

export interface ImageHttpFetchResult {
  bytesBase64: string;
  mimeType: string;
}

export interface ImageHttpServiceInterface {
  getFetchUrl(url: string, profile?: ImageRenderProfileId): string;
  assertCacheAccess(url: string): Promise<void>;
  fetchImage(url: string): Promise<ImageHttpFetchResult>;
}
