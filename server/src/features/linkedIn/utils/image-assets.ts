import { getGlobalImageAssetStoragePath } from "~/features/core/utils/image-url";
import { normalizeSocialAccountHandle } from "@app/common/features/social-media/utils/profile-assets";

export const getLinkedInMediaAssetPath = (assetId: string): string =>
  getGlobalImageAssetStoragePath(assetId);

export const getLinkedInAuthorAvatarAssetPath = (
  authorHandle: string,
): string =>
  `avatars/linkedin/${normalizeSocialAccountHandle(authorHandle) ?? authorHandle.trim()}`;

export const getLinkedInProfileAvatarAssetPath = (
  contentEntityId: string,
): string => `avatars/linkedin-profile/${contentEntityId.trim()}`;

export const getLinkedInProfileBannerAssetPath = (
  contentEntityId: string,
): string => `banners/linkedin-profile/${contentEntityId.trim()}`;

export const getLinkedInCompanyLogoAssetPath = (
  contentEntityId: string,
): string => `avatars/linkedin-company/${contentEntityId.trim()}`;

export const getLinkedInCompanyBannerAssetPath = (
  contentEntityId: string,
): string => `banners/linkedin-company/${contentEntityId.trim()}`;
