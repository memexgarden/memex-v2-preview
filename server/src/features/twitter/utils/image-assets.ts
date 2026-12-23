import { getGlobalImageAssetStoragePath } from "~/features/core/utils/image-url";
import { normalizeSocialAccountHandle } from "@app/common/features/social-media/utils/profile-assets";

export const getTwitterMediaAssetPath = (assetId: string): string =>
  getGlobalImageAssetStoragePath(assetId);

export const getTwitterAvatarAssetPath = (authorHandle: string): string =>
  `avatars/twitter/${normalizeSocialAccountHandle(authorHandle) ?? authorHandle.trim()}`;

export const getTwitterProfileAvatarAssetPath = (
  contentEntityId: string,
): string => `avatars/twitter-profile/${contentEntityId.trim()}`;

export const getTwitterProfileBannerAssetPath = (
  contentEntityId: string,
): string => `banners/twitter-profile/${contentEntityId.trim()}`;
