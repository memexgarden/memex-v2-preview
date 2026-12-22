import { Effect } from "effect";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { PageInteractionsBackgroundRemoteInterface } from "@/features/page-interactions/logic/types";
import { classifyPublicWebContent } from "@app/common/features/page-interactions/public-web-detection";
import { parseSharedLinkUrl } from "@app/common/features/sharing/shared-link-url";
import { isMemexUrl } from "@/utils/memex-url-utils";
import { getContentEntityUrl } from "@/utils/page-interactions";
import type { ExtUIDependencies } from "./global-ui-logic-types";

export const YOUTUBE_SAVE_CURRENT_PAGE_TIMEOUT_MS = 60_000;
export const YOUTUBE_SAVE_CURRENT_PAGE_RECOVERY_TIMEOUT_MS = 5_000;
export const YOUTUBE_SAVE_CURRENT_PAGE_RECOVERY_INTERVAL_MS = 500;
export const SAVE_ENTITLEMENTS_REFRESH_DELAY_MS = 20_000;
export const SAVE_CURRENT_PAGE_TIMEOUT_ERROR_PREFIX =
  "RPC call timeout: pageInteractions.saveCurrentPage";

export const tryAsync = <A>(run: () => Promise<A>): Effect.Effect<A, unknown> =>
  Effect.tryPromise({ try: run, catch: (error) => error });

/** The file name for an image saved from the page, from its URL or its data URL type. */
export function getImageFileName(params: {
  imageUrl: string;
  imageBase64: string;
}): string {
  const { imageUrl, imageBase64 } = params;

  try {
    const parsedUrl = new URL(imageUrl);
    const lastPathSegment = parsedUrl.pathname.split("/").pop()?.trim();

    if (lastPathSegment && lastPathSegment.includes(".")) {
      return decodeURIComponent(lastPathSegment);
    }
  } catch {
    // Ignore invalid URLs and fall back to an inferred file name.
  }

  const mimeTypeMatch = imageBase64.match(/^data:([^;]+);base64,/i);
  const mimeType = mimeTypeMatch?.[1]?.toLowerCase();
  const extension =
    mimeType === "image/jpeg"
      ? "jpg"
      : mimeType === "image/gif"
        ? "gif"
        : mimeType === "image/webp"
          ? "webp"
          : mimeType === "image/svg+xml"
            ? "svg"
            : "png";

  return `saved-image.${extension}`;
}

/** The message shown when a page save fails, without the cloud functions prefix. */
export function formatSavePageErrorMessage(error: unknown): string {
  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "";
  const normalized = rawMessage.toLowerCase();
  const isReachabilityError =
    normalized.includes("failed to fetch") ||
    normalized.includes("could not reach memex") ||
    normalized.includes("network request failed") ||
    normalized.includes("load failed") ||
    normalized.includes("offline") ||
    normalized.includes("internet connection") ||
    normalized.includes("network connection") ||
    normalized.includes("timed out") ||
    normalized.includes("timeout") ||
    normalized.includes("econnreset") ||
    normalized.includes("enotfound");
  if (isReachabilityError) {
    return "Error saving page: Could not reach Memex.";
  }
  const cleanedMessage = rawMessage
    .replace(/^\[CloudFunctionsService\]\s+\S+\s+failed\s*\([^)]*\):\s*/i, "")
    .replace(/^\[CloudFunctionsService\]\s+/i, "")
    .trim();
  return `Error saving page: ${cleanedMessage || "Please try again."}`;
}

/** The public web content type of the page, or null when its HTML is empty. */
export function classifyCurrentWebPage(params: {
  pageUrl: string;
  html: string;
}): ReturnType<typeof classifyPublicWebContent> | null {
  const html = params.html.trim();
  if (!html) {
    return null;
  }

  return classifyPublicWebContent({
    pageUrl: params.pageUrl,
    html,
  });
}

/** The URL of a pending search entry for a content entity that the page saves. */
export function getPendingSearchEntryUrl(
  entity: ContentEntity,
  services: Pick<
    ExtUIDependencies["services"],
    "runtimeConfig" | "globalUIBrowser"
  >,
): string {
  return (
    entity.url ??
    getContentEntityUrl(entity, services.runtimeConfig) ??
    services.globalUIBrowser.getCurrentPageSourceUrlOverride() ??
    window.location.href
  );
}

export function resolveCurrentPageUrl(params: {
  entityUrl: string;
  sourceUrlOverride?: string | null;
  windowUrl: string;
}): string {
  const { entityUrl, sourceUrlOverride, windowUrl } = params;
  if (sourceUrlOverride) {
    return sourceUrlOverride;
  }

  if (!windowUrl) {
    return entityUrl;
  }
  if (!entityUrl) {
    return windowUrl;
  }

  try {
    const parsedWindowUrl = new URL(windowUrl);
    const isPlaceholderTestUrl =
      (parsedWindowUrl.hostname === "localhost" ||
        parsedWindowUrl.hostname === "127.0.0.1") &&
      parsedWindowUrl.pathname === "/" &&
      parsedWindowUrl.search.length === 0 &&
      parsedWindowUrl.hash.length === 0;

    if (isPlaceholderTestUrl) {
      return entityUrl;
    }
  } catch {
    // Ignore invalid window URLs and fall back to the live location.
  }

  return windowUrl;
}

export function parseViewerRouteContentId(url: string): string | null {
  if (!isMemexUrl(url)) {
    return null;
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    return null;
  }

  const target = parseSharedLinkUrl(parsedUrl.toString());
  if (target?.kind !== "content") {
    return null;
  }

  const targetContentId = target.contentId.trim();
  return targetContentId || null;
}

export function resolveViewerRouteTargetEntity(
  url: string,
  pageInteractions: Pick<
    PageInteractionsBackgroundRemoteInterface,
    "getContentEntities"
  >,
): Effect.Effect<ContentEntity | null, unknown> {
  const contentId = parseViewerRouteContentId(url);
  if (!contentId) return Effect.succeed(null);
  return Effect.tryPromise({
    try: () => pageInteractions.getContentEntities({ contentIds: [contentId] }),
    catch: (error) => error,
  }).pipe(Effect.map(([entity]) => entity ?? null));
}
