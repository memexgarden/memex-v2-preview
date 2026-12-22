import type {
  SocialImageAssetTransform,
  SocialRemoteImageAsset,
  SocialServiceInterface,
  SocialStorageInterface,
} from "../types";

export type SocialImageAssetProcessing = {
  format: "webp";
  transform?: SocialImageAssetTransform;
};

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

export async function uploadRemoteImageAsset(
  deps: RemoteImageAssetDeps,
  params: {
    sourceUrl: string;
    assetPath: string;
    processing?: SocialImageAssetProcessing;
  },
): Promise<SocialRemoteImageAsset> {
  const asset = await deps.service.fetchRemoteImageAsset(params.sourceUrl);

  await deps.storage.uploadImageAsset({
    assetPath: params.assetPath,
    bytes: asset.bytes,
    contentType: asset.contentType,
  });

  if (params.processing?.format !== "webp") {
    return asset;
  }

  const processedAsset = {
    bytes: await deps.storage.downloadTransformedImageAsset({
      assetPath: params.assetPath,
      transform: params.processing.transform ?? DEFAULT_PROFILE_IMAGE_TRANSFORM,
    }),
    contentType: "image/webp",
  };

  await deps.storage.uploadImageAsset({
    assetPath: params.assetPath,
    bytes: processedAsset.bytes,
    contentType: processedAsset.contentType,
  });

  return processedAsset;
}

/** Uses the first source that can be fetched and stored. */
export async function uploadRemoteImageAssetFromSources(
  deps: RemoteImageAssetDeps,
  params: {
    sourceUrls: Array<string | undefined>;
    assetPath: string;
    processing?: SocialImageAssetProcessing;
  },
): Promise<SocialRemoteImageAsset & { sourceUrl: string }> {
  let lastError: unknown = null;

  for (const sourceUrl of params.sourceUrls) {
    const normalizedSourceUrl = sourceUrl?.trim();
    if (!normalizedSourceUrl) {
      continue;
    }

    try {
      const asset = await uploadRemoteImageAsset(deps, {
        sourceUrl: normalizedSourceUrl,
        assetPath: params.assetPath,
        processing: params.processing,
      });

      return {
        ...asset,
        sourceUrl: normalizedSourceUrl,
      };
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError ?? new Error("No avatar source URLs were available");
}
