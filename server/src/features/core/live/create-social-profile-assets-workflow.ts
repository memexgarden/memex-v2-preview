import {
  buildUnavatarUrl,
  getSocialAvatarAssetPath,
  hasStoredImageAssetPath,
  uploadRemoteProfileImageAssetFromSources,
} from "~/features/social/utils/profile-assets";
import type { FunctionHandlerDeps } from "../handlers/types";

export function createSocialProfileAssetsWorkflow(): FunctionHandlerDeps["socialProfileAssetsWorkflow"] {
  return {
    buildUnavatarUrl,
    getSocialAvatarAssetPath,
    hasStoredImageAssetPath,
    uploadRemoteProfileImageAssetFromSources,
  };
}
