import { AccountChangedError } from "@/features/core/utils/require-current-account";
import { Effect } from "effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import { isUuidString } from "@app/common/features/core/utils/content/content-id-policy";
import { arrayBufferToBase64 } from "@app/common/features/core/utils/blob-utils";
import type { ImageUrlRuntimeConfig } from "@app/common/features/core/utils/runtime-config";
import { HOSTED_MEMEX_PUBLIC_ORIGIN } from "@app/common/features/self-hosting/types";
import {
  getMemexPublicAssetPathFromUrl,
  getPublicAssetUrl,
  type ImageRenderProfileId,
} from "@app/common/features/image-support/utils/image-url";
import type { ImageHttpFetchResult, ImageHttpServiceInterface } from "./types";

export interface ImageHttpServiceDeps {
  fetch: typeof fetch;
  runtimeConfig: ImageUrlRuntimeConfig;
  getCurrentUser(): Promise<{ uid: string } | null>;
  refreshIdToken(): Promise<{ accessToken: string }>;
}

const PUBLIC_IMAGE_PATH_PREFIX = "/api/v1/functions/public-image/";
const PUBLIC_STORAGE_OBJECT_PATH_PREFIX = "/api/v1/storage/object/public/";
const IMAGE_STORAGE_OBJECT_PATH_PREFIX = "/api/v1/storage/object/images/";
function normalizePublicAssetPath(path: string): string {
  let normalizedPath = path.trim().replace(/^\/+/, "");

  while (normalizedPath.startsWith("images/images/")) {
    normalizedPath = normalizedPath.slice("images/".length);
  }

  return normalizedPath;
}

function getControlledPublicAssetPath(
  url: URL,
  runtimeConfig: ImageUrlRuntimeConfig,
): string | null {
  if (url.pathname.startsWith(PUBLIC_IMAGE_PATH_PREFIX)) {
    return normalizePublicAssetPath(
      url.pathname.slice(PUBLIC_IMAGE_PATH_PREFIX.length),
    );
  }

  if (url.pathname.startsWith(PUBLIC_STORAGE_OBJECT_PATH_PREFIX)) {
    return normalizePublicAssetPath(
      url.pathname.slice(PUBLIC_STORAGE_OBJECT_PATH_PREFIX.length),
    );
  }

  if (url.pathname.startsWith(IMAGE_STORAGE_OBJECT_PATH_PREFIX)) {
    return normalizePublicAssetPath(
      `images/${url.pathname.slice(IMAGE_STORAGE_OBJECT_PATH_PREFIX.length)}`,
    );
  }

  if (runtimeConfig.mediaBaseUrl) {
    const mediaUrl = new URL(runtimeConfig.mediaBaseUrl);
    const mediaPathPrefix = `${mediaUrl.pathname.replace(/\/$/, "")}/`;
    if (
      url.origin === mediaUrl.origin &&
      url.pathname.startsWith(mediaPathPrefix)
    ) {
      return normalizePublicAssetPath(
        url.pathname.slice(mediaPathPrefix.length),
      );
    }
  }

  return null;
}

function shouldFetchPublicAssetThroughFunction(assetPath: string): boolean {
  return assetPath.startsWith("images/favicons/");
}

// Identifies the owner from a recognized asset path. The cached fetcher
// canonicalizes the URL before fetching it. Hosted public storage skips the
// session lookup.
function getUserImageOwnerId(
  url: string,
  runtimeConfig: ImageUrlRuntimeConfig,
): string | null {
  const parsed = new URL(url);
  if (parsed.origin === HOSTED_MEMEX_PUBLIC_ORIGIN) {
    return null;
  }

  const segments = getControlledPublicAssetPath(parsed, runtimeConfig)
    ?.replace(/^images\//, "")
    .split("/");

  if (segments?.length !== 2) return null;
  const ownerId = decodeURIComponent(segments[0]);
  return isUuidString(ownerId) ? ownerId : null;
}

export class ImageHttpService implements ImageHttpServiceInterface {
  constructor(private readonly deps: ImageHttpServiceDeps) {}

  /**
   * The URL to fetch and cache an image under. A Memex asset gets its
   * canonical URL, with the render profile's size unless the URL carries
   * its own query.
   */
  getFetchUrl(url: string, profile?: ImageRenderProfileId): string {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return url;
    }

    const assetPath = getControlledPublicAssetPath(
      parsed,
      this.deps.runtimeConfig,
    );
    if (!assetPath) {
      return url;
    }

    const canApplyProfile =
      profile != null &&
      !parsed.search &&
      getMemexPublicAssetPathFromUrl(parsed, this.deps.runtimeConfig) != null;
    const canonicalUrl = getPublicAssetUrl(
      {
        path: assetPath,
        delivery: shouldFetchPublicAssetThroughFunction(assetPath)
          ? "function"
          : "media",
        profile: canApplyProfile ? profile : undefined,
      },
      this.deps.runtimeConfig,
    );

    return `${canonicalUrl}${parsed.search}`;
  }

  assertCacheAccess(url: string) {
    return Effect.gen({ self: this }, function* () {
      const ownerId = getUserImageOwnerId(url, this.deps.runtimeConfig);
      if (!ownerId) return;
      const user = yield* cacheRead(() => this.deps.getCurrentUser());
      if (user?.uid !== ownerId)
        return yield* Effect.fail(new AccountChangedError());
    });
  }

  fetchImage(url: string): Effect.Effect<ImageHttpFetchResult, unknown> {
    return Effect.gen({ self: this }, function* () {
      const ownerId = getUserImageOwnerId(url, this.deps.runtimeConfig);
      const session = ownerId
        ? yield* cacheRead(() => this.deps.refreshIdToken())
        : null;
      yield* this.assertCacheAccess(url);
      // Keep cancellation attached until the response body has been read.
      const request = new AbortController();
      return yield* Effect.gen({ self: this }, function* () {
        const response = yield* cacheRead(() =>
          this.deps.fetch(url, {
            signal: request.signal,
            headers: session
              ? { Authorization: `Bearer ${session.accessToken}` }
              : undefined,
          }),
        );
        if (!response.ok) {
          return yield* Effect.fail(
            new Error(response.statusText || String(response.status)),
          );
        }
        const bytes = yield* cacheRead(() => response.arrayBuffer());
        return {
          bytesBase64: arrayBufferToBase64(bytes),
          mimeType: response.headers.get("content-type") || "image/jpeg",
        };
      }).pipe(Effect.ensuring(Effect.sync(() => request.abort())));
    });
  }
}
