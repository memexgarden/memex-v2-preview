import { getGlobalImageAssetStoragePath } from "~/features/core/utils/image-url";
import { getSocialAvatarAssetPath } from "../../social/utils/profile-assets";

export const getTiktokMediaAssetPath = (assetId: string): string =>
  getGlobalImageAssetStoragePath(assetId);

export const getTiktokAvatarAssetPath = (accountHandle: string): string =>
  getSocialAvatarAssetPath({
    network: "tiktok",
    handle: accountHandle,
  });
