import type { ImageUrlRuntimeConfig } from "@app/common/features/core/utils/runtime-config";
import { normalizeSocialAccountHandle } from "@app/common/features/social-media/utils/profile-assets";
import {
  getGlobalImageAssetPath,
  getPublicAssetUrl,
} from "@app/common/features/image-support/utils/image-url";

export const getFacebookMediaUrl = (
  assetId: string,
  runtimeConfig: ImageUrlRuntimeConfig,
): string =>
  getPublicAssetUrl(
    {
      path: getGlobalImageAssetPath(assetId),
    },
    runtimeConfig,
  );
export const getInstagramMediaUrl = (
  assetId: string,
  runtimeConfig: ImageUrlRuntimeConfig,
): string =>
  getPublicAssetUrl(
    {
      path: getGlobalImageAssetPath(assetId),
    },
    runtimeConfig,
  );
export const getRedditMediaUrl = (
  assetId: string,
  runtimeConfig: ImageUrlRuntimeConfig,
): string =>
  getPublicAssetUrl(
    {
      path: getGlobalImageAssetPath(assetId),
    },
    runtimeConfig,
  );
export const getTwitterMediaUrl = (
  assetId: string,
  runtimeConfig: ImageUrlRuntimeConfig,
): string =>
  getPublicAssetUrl(
    {
      path: getGlobalImageAssetPath(assetId),
    },
    runtimeConfig,
  );
export const getInstagramAvatarUrl = (
  authorHandle: string,
  runtimeConfig: ImageUrlRuntimeConfig,
): string =>
  getPublicAssetUrl(
    {
      path: `images/avatars/instagram/${normalizeSocialAccountHandle(authorHandle) ?? authorHandle.trim()}`,
    },
    runtimeConfig,
  );
