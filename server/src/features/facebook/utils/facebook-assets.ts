import { Effect } from "effect";
import type { VideoMediaEntry } from "@app/common/features/page-interactions/types";
import { getGlobalImageAssetStoragePath } from "~/features/core/utils/image-url";
import { attempt } from "../../core/utils/attempt";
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

export function uploadRemoteAsset(params: {
  deps: WrapperDeps;
  sourceUrl: string;
  assetPath: string;
}): Effect.Effect<void, unknown> {
  const { services, storage } = params.deps;
  return attempt(async () =>
    services.facebook.fetchRemoteAsset(params.sourceUrl),
  ).pipe(
    Effect.flatMap(({ bytes, contentType }) =>
      Effect.uninterruptible(
        attempt(async () =>
          storage.facebook.uploadImageAsset({
            assetPath: params.assetPath,
            bytes,
            contentType,
          }),
        ),
      ),
    ),
    Effect.asVoid,
  );
}
