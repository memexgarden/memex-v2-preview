import type { VideoMediaEntry } from "@app/common/features/page-interactions/types";
import { getGlobalImageAssetStoragePath } from "~/features/core/utils/image-url";
import type { WrapperDeps } from "@shared/wrapper.ts";

export const getFacebookAvatarAssetPath = (authorId: string): string =>
  `avatars/facebook/${authorId}`;

export const getFacebookMediaAssetPath = (assetId: string): string =>
  getGlobalImageAssetStoragePath(assetId);

export function getFacebookTranscriptSourceUrl(
  video: Pick<VideoMediaEntry, "audio_url" | "original_url">,
): string | undefined {
  return video.audio_url?.trim() || video.original_url?.trim() || undefined;
}

export async function uploadRemoteAsset(params: {
  deps: WrapperDeps;
  sourceUrl: string;
  assetPath: string;
}): Promise<{ bytes: Uint8Array; contentType: string }> {
  const asset = await params.deps.services.facebook.fetchRemoteAsset(
    params.sourceUrl,
  );
  await params.deps.storage.facebook.uploadImageAsset({
    assetPath: params.assetPath,
    bytes: asset.bytes,
    contentType: asset.contentType,
  });

  return asset;
}
