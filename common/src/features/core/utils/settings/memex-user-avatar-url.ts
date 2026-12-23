import { getPublicAssetUrl } from "@app/common/features/image-support/utils/image-url";
import type { ImageUrlRuntimeConfig } from "@app/common/features/core/utils/runtime-config";

export const MEMEX_USER_AVATAR_CACHE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

export function getMemexUserAvatarAssetPath(userId: string): string {
  return `images/avatars/memex/${userId}/avatar`;
}

export function getMemexUserBannerAssetPath(userId: string): string {
  return `images/banners/memex/${userId}/banner`;
}

export function getMemexUserAvatarUrl(
  userId: string,
  runtimeConfig: ImageUrlRuntimeConfig,
): string {
  return getPublicAssetUrl(
    {
      path: getMemexUserAvatarAssetPath(userId),
      profile: "original",
    },
    runtimeConfig,
  );
}

export function getMemexUserBannerUrl(
  userId: string,
  runtimeConfig: ImageUrlRuntimeConfig,
): string {
  return getPublicAssetUrl(
    {
      path: getMemexUserBannerAssetPath(userId),
      profile: "original",
    },
    runtimeConfig,
  );
}
