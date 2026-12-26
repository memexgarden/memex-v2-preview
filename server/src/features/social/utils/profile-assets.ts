import type { FunctionHandlerDeps } from "../../core/handlers/types";
import {
  normalizeSocialAccountHandle,
  type SocialAvatarNetwork,
} from "@app/common/features/social-media/utils/profile-assets";
import {
  uploadRemoteImageAssetFromSources,
  type RemoteImageAssetDeps,
} from "./remote-image-assets";
import type { SocialProfileAssetOperations } from "../types";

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

export const hasStoredImageAssetPath: SocialProfileAssetOperations["hasStoredImageAssetPath"] =
  ({ deps, ...params }) => deps.storage.social.hasImageAsset(params);

export const uploadRemoteProfileImageAssetFromSources: SocialProfileAssetOperations["uploadRemoteProfileImageAssetFromSources"] =
  ({ deps, ...params }) =>
    uploadRemoteImageAssetFromSources(remoteImageAssetDeps(deps), params);
