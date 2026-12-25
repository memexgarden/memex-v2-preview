import { Effect, Result } from "effect";
import type {
  SocialImageAssetTransform,
  SocialRemoteImageAsset,
  SocialServiceInterface,
  SocialStorageInterface,
  SocialImageAssetProcessing,
} from "../types";

export interface RemoteImageAssetDeps {
  service: SocialServiceInterface;
  storage: Pick<
    SocialStorageInterface,
    "uploadImageAsset" | "downloadTransformedImageAsset"
  >;
}

const DEFAULT_PROFILE_IMAGE_TRANSFORM: SocialImageAssetTransform = {
  width: 1600,
  height: 1600,
  resize: "contain",
  quality: 80,
};

/** A stop ends the downloads. An upload that started still finishes. */
export function uploadRemoteImageAsset(
  { service, storage }: RemoteImageAssetDeps,
  params: {
    sourceUrl: string;
    assetPath: string;
    processing?: SocialImageAssetProcessing;
  },
): Effect.Effect<SocialRemoteImageAsset, unknown> {
  const { assetPath, processing } = params;
  return Effect.gen(function* () {
    const asset = yield* service.fetchRemoteImageAsset(params.sourceUrl);
    yield* storage.uploadImageAsset({
      assetPath,
      bytes: asset.bytes,
      contentType: asset.contentType,
    });
    if (processing?.format !== "webp") return asset;

    const processedAsset = {
      bytes: yield* storage.downloadTransformedImageAsset({
        assetPath,
        transform: processing.transform ?? DEFAULT_PROFILE_IMAGE_TRANSFORM,
      }),
      contentType: "image/webp",
    };
    yield* storage.uploadImageAsset({ assetPath, ...processedAsset });
    return processedAsset;
  });
}

/** Uses the first source that can be fetched and stored. */
export function uploadRemoteImageAssetFromSources(
  deps: RemoteImageAssetDeps,
  params: {
    sourceUrls: Array<string | undefined>;
    assetPath: string;
    processing?: SocialImageAssetProcessing;
  },
): Effect.Effect<SocialRemoteImageAsset & { sourceUrl: string }, unknown> {
  const { assetPath, processing } = params;
  return Effect.gen(function* () {
    let lastError: unknown = null;
    for (const value of params.sourceUrls) {
      const sourceUrl = value?.trim();
      if (!sourceUrl) continue;
      const stored = yield* Effect.result(
        uploadRemoteImageAsset(deps, { sourceUrl, assetPath, processing }),
      );
      if (Result.isSuccess(stored)) return { ...stored.success, sourceUrl };
      lastError = stored.failure;
    }
    return yield* Effect.fail(
      lastError ?? new Error("No avatar source URLs were available"),
    );
  });
}
