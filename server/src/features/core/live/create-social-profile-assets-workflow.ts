import { getSocialAvatarAssetPath } from "@app/common/features/social-media/utils/profile-assets";
import {
  buildUnavatarUrl,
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
