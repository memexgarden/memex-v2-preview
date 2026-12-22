import { getFaviconAssetPathForHost } from "@app/common/features/core/utils/content/favicon-asset-path";
import type { ImageUrlRuntimeConfig } from "@app/common/features/core/utils/runtime-config";
import { getPublicAssetUrl } from "@app/common/features/image-support/utils/image-url";

export const getFaviconByUrl = (
  url: string | null | undefined,
  runtimeConfig: ImageUrlRuntimeConfig,
): string | undefined => {
  if (!url) {
    return undefined;
  }

  try {
    let domain = new URL(url).hostname;
    if (domain === "twitter.com") {
      domain = "x.com";
    }
    const assetPath = getFaviconAssetPathForHost(domain);
    return assetPath
      ? getPublicAssetUrl({ path: assetPath }, runtimeConfig)
      : undefined;
  } catch {
    return undefined;
  }
};
