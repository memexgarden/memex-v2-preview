import type { FunctionHandlerDeps } from "../../core/handlers/types";
import {
  normalizeSocialAccountHandle,
  type SocialAvatarNetwork,
} from "@app/common/features/social/utils/profile-assets";
import {
  uploadRemoteImageAsset,
  uploadRemoteImageAssetFromSources,
  type RemoteImageAssetDeps,
  type SocialImageAssetProcessing,
} from "./remote-image-assets";

export {
  getSocialAvatarAssetPath,
  normalizeSocialAccountHandle,
} from "@app/common/features/social/utils/profile-assets";

export function buildUnavatarUrl(params: {
  network: SocialAvatarNetwork;
  handle: string;
}): string {
  const normalizedHandle = normalizeSocialAccountHandle(params.handle);
  if (!normalizedHandle) {
    throw new Error(
      `Cannot derive ${params.network} Unavatar URL from handle "${params.handle}"`,
    );
  }

  const provider = params.network === "twitter" ? "twitter" : params.network;
  return `https://unavatar.io/${provider}/${encodeURIComponent(normalizedHandle)}`;
}

function remoteImageAssetDeps(
  deps: Pick<FunctionHandlerDeps, "services" | "storage">,
): RemoteImageAssetDeps {
  return { service: deps.services.social, storage: deps.storage.social };
}

export async function hasStoredImageAssetPath(params: {
  deps: Pick<FunctionHandlerDeps, "services" | "storage">;
  assetPath: string;
  contentType?: string;
}): Promise<boolean> {
  return params.deps.storage.social.hasImageAsset(params);
}

export async function uploadRemoteProfileImageAsset(params: {
  deps: Pick<FunctionHandlerDeps, "services" | "storage">;
  sourceUrl: string;
  assetPath: string;
  processing?: SocialImageAssetProcessing;
}): Promise<{ bytes: Uint8Array; contentType: string }> {
  return uploadRemoteImageAsset(remoteImageAssetDeps(params.deps), params);
}

export async function uploadRemoteProfileImageAssetFromSources(params: {
  deps: Pick<FunctionHandlerDeps, "services" | "storage">;
  sourceUrls: Array<string | undefined>;
  assetPath: string;
  processing?: SocialImageAssetProcessing;
}): Promise<{
  bytes: Uint8Array;
  contentType: string;
  sourceUrl: string;
}> {
  return uploadRemoteImageAssetFromSources(
    remoteImageAssetDeps(params.deps),
    params,
  );
}
