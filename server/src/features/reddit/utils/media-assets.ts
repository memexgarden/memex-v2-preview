import { getGlobalImageAssetStoragePath } from "~/features/core/utils/image-url";
import type { WrapperDeps } from "@shared/wrapper.ts";

export const getRedditMediaAssetPath = (assetId: string): string =>
  getGlobalImageAssetStoragePath(assetId);

export const getRedditVideoAssetPath = (assetId: string): string =>
  `reddit-videos/${assetId}`;

export async function hasStoredRedditAsset(params: {
  deps: WrapperDeps;
  assetPath: string;
}): Promise<boolean> {
  return params.deps.storage.reddit.hasMediaAsset(params.assetPath);
}
