import type { IconSource } from "@/features/icons/types";
import { getNativeHostEnvironment } from "@/features/core/utils/host-environment";
import {
  MOBILE_IMAGE_FULLSCREEN_REQUEST_MESSAGE_TYPE,
  MOBILE_BROWSER_OPEN_EXTERNAL_URL_MESSAGE_TYPE,
  MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE,
} from "@/features/mobile-browser/types";
import type {
  AnnotationEntity,
  ContentEntity,
  SelectorEntity,
  SubstackPublicationContentEntity,
} from "@app/common/features/page-interactions/types";
import { getContentEntityReferenceIds } from "@app/common/features/page-interactions/types";
import { resolveAnnotationReferenceEntityFromCache } from "@/features/core/utils/annotation-export";
import { getPublicImageUrl } from "@app/common/features/image-support/utils/image-url";
import { getContentEntityUrl } from "@app/common/features/core/utils/content/content-entity-utils";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import { resolveEntityFromCache } from "../logic";
import {
  getPreservedMobileViewerSearch,
  getViewerUrlForContentEntity,
} from "@/features/core/utils/open-in-viewer";
import { getMemexUrl } from "@/features/core/utils/memex-url-utils";
import type { SearchResultEntity } from "../../search-container/logic";
import {
  buildSharedAskPath,
  buildSharedReadPath,
} from "@app/common/features/core/utils/content/shared-link-url";
import { GlobeIcon, PlayIcon } from "@/features/icons/ui";

export function shouldForceMobileActionSheetForCurrentWindow(): boolean {
  if (typeof window === "undefined") {
    return false;
  }

  const hostEnvironment = getNativeHostEnvironment(window);
  if (hostEnvironment?.presentation === "web") {
    return false;
  }

  return (
    hostEnvironment?.presentation === "touch" ||
    new URLSearchParams(window.location.search).get("mobilePreview") === "1"
  );
}

export const getCurrentLocationSearch = (): string =>
  typeof window !== "undefined" ? window.location.search : "";

export type NativeOpenTarget = {
  label: string;
  icon: IconSource;
  originalImage: boolean;
};

export function getMobilePlatformFromCurrentWindow():
  "ios" | "android" | undefined {
  if (typeof window === "undefined") {
    return undefined;
  }

  const mobilePlatform = new URLSearchParams(window.location.search).get(
    "mobilePlatform",
  );

  return mobilePlatform === "ios" || mobilePlatform === "android"
    ? mobilePlatform
    : undefined;
}

export function getNativeOpenTarget(params: {
  entity: SearchResultEntity;
  platform?: "ios" | "android";
}): NativeOpenTarget {
  switch (params.entity.type) {
    case "twitter":
    case "twitterProfile":
      return { label: "X", icon: "xLogo", originalImage: true };
    case "youtube":
    case "youtubeShorts":
    case "youtubeChannel":
      return {
        label: "YouTube",
        icon: "youtubeLogo",
        originalImage: true,
      };
    case "reddit":
    case "subreddit":
      return { label: "Reddit", icon: "reddit", originalImage: true };
    case "instagram":
    case "instagramProfile":
      return {
        label: "Instagram",
        icon: "instagramLogo",
        originalImage: true,
      };
    case "linkedin":
      return { label: "LinkedIn", icon: "linkedin", originalImage: true };
    case "tiktok":
      return { label: "TikTok", icon: "tiktokLogo", originalImage: true };
    case "rumble":
    case "rumbleChannel":
      return { label: "Rumble", icon: PlayIcon, originalImage: false };
    default:
      return {
        label: params.platform === "ios" ? "Safari" : "Browser",
        icon: GlobeIcon,
        originalImage: false,
      };
  }
}

export function openUrlViaNativeOptions(url: string): void {
  const bridge = (
    window as Window & {
      ReactNativeWebView?: {
        postMessage?: (message: string) => void;
      };
    }
  ).ReactNativeWebView;

  if (typeof bridge?.postMessage === "function") {
    const message = JSON.stringify({
      type: MOBILE_BROWSER_OPEN_EXTERNAL_URL_MESSAGE_TYPE,
      url,
    });
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- ReactNativeWebView.postMessage takes only the serialized message string and has no targetOrigin argument
    bridge.postMessage(message);
    return;
  }

  window.open(url, "_blank", "noopener,noreferrer");
}

function getMobileWebViewBrowserUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const hostname = parsed.hostname.toLowerCase().replace(/^www\./, "");

    if (hostname === "x.com" || hostname.endsWith(".x.com")) {
      parsed.hostname = "mobile.twitter.com";
      return parsed.toString();
    }

    if (hostname === "twitter.com" || hostname.endsWith(".twitter.com")) {
      parsed.hostname = "mobile.twitter.com";
      return parsed.toString();
    }
  } catch {
    return url;
  }

  return url;
}

export function openUrlInMobileAppWebView(
  url: string,
  options: { savedUrl?: string | null; selectorId?: string | null } = {},
): boolean {
  const bridge = (
    window as Window & {
      ReactNativeWebView?: {
        postMessage?: (message: string) => void;
      };
    }
  ).ReactNativeWebView;

  if (typeof bridge?.postMessage !== "function") {
    return false;
  }

  const message = JSON.stringify({
    type: MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE,
    url: getMobileWebViewBrowserUrl(url),
    savedUrl: options.savedUrl
      ? getMobileWebViewBrowserUrl(options.savedUrl)
      : undefined,
    selectorId: options.selectorId ?? undefined,
    returnToDashboard: true,
  });
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- ReactNativeWebView.postMessage takes only the serialized message string and has no targetOrigin argument
  bridge.postMessage(message);
  return true;
}

export function showImageInMobileNativeFullscreen(params: {
  url: string;
  altText?: string | null;
}): boolean {
  const bridge = (
    window as Window & {
      ReactNativeWebView?: {
        postMessage?: (message: string) => void;
      };
    }
  ).ReactNativeWebView;

  if (typeof bridge?.postMessage !== "function") {
    return false;
  }

  const message = JSON.stringify({
    type: MOBILE_IMAGE_FULLSCREEN_REQUEST_MESSAGE_TYPE,
    url: params.url,
    altText: params.altText ?? undefined,
  });
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- ReactNativeWebView.postMessage takes only the serialized message string and has no targetOrigin argument
  bridge.postMessage(message);
  return true;
}

export function openUrlInNewBrowserTab(url: string): void {
  window.open(url, "_blank", "noopener,noreferrer");
}

export function getViewerUrlForResultCardContentId(contentId: string): string {
  const search =
    typeof window === "undefined"
      ? ""
      : getPreservedMobileViewerSearch(window.location.search);
  const viewerParams = new URLSearchParams(search);
  const queryString = viewerParams.toString().replace(/\+/g, "%20");

  return getMemexUrl(
    `${buildSharedReadPath({ contentId })}${queryString ? `?${queryString}` : ""}`,
  );
}

export function getAiChatUrlForResultCardThread(threadId: string): string {
  const search =
    typeof window === "undefined"
      ? ""
      : getPreservedMobileViewerSearch(window.location.search);
  const params = new URLSearchParams(search);
  params.set("agentSessionId", threadId);
  params.delete("threadId");
  params.delete("content_id");
  const queryString = params.toString().replace(/\+/g, "%20");

  return getMemexUrl(
    `${buildSharedAskPath()}${queryString ? `?${queryString}` : ""}`,
  );
}

export function getPrimaryMobileMemexOpenUrl(params: {
  entity: SearchResultEntity;
  shareUrl: string | null;
  viewerUrl: string;
}): string {
  if (params.entity.type === "chatThread") {
    return getAiChatUrlForResultCardThread(params.entity.id);
  }

  if (params.entity.type === "pdf") {
    return params.viewerUrl;
  }

  if (params.entity.type === "substackPublication") {
    const publicationEntity = params.entity as SubstackPublicationContentEntity;
    return publicationEntity.site_url ?? publicationEntity.feed_url;
  }

  return params.shareUrl ?? params.viewerUrl;
}

type MobileMemexOpenTarget = {
  url: string;
  savedUrl?: string | null;
  selectorId?: string;
};
const getAnnotationMobileMemexOpenTarget = (params: {
  annotation: AnnotationEntity;
  referenceIds: string[];
  contentEntitiesById: Record<string, ContentEntity>;
  userId?: string;
  runtimeConfig: ExtUIContextType["services"]["runtimeConfig"];
  getRelatedContentIds?: (id: string) => string[] | undefined;
}): MobileMemexOpenTarget | null => {
  const selectorEntity = params.referenceIds
    .map((referenceId) =>
      resolveEntityFromCache(params.contentEntitiesById, referenceId),
    )
    .find((entity): entity is SelectorEntity => entity?.type === "selector");
  const parentEntity =
    (selectorEntity?.target_entity as ContentEntity | undefined) ??
    resolveEntityFromCache(
      params.contentEntitiesById,
      selectorEntity?.target_id,
    ) ??
    resolveAnnotationReferenceEntityFromCache({
      cache: params.contentEntitiesById,
      annotationId: params.annotation.id,
      relatedContentIds: params.referenceIds,
    });
  if (
    parentEntity == null ||
    parentEntity.type === "selector" ||
    parentEntity.type === "annotation"
  ) {
    return null;
  }
  const selectorId = selectorEntity?.id;
  const url =
    parentEntity.type === "pdf"
      ? getViewerUrlForContentEntity(parentEntity, params.runtimeConfig, {
          selectorId,
        })
      : getContentEntityUrl(parentEntity, params.runtimeConfig, {
          userId: params.userId,
          getPublicImageUrl,
          getParentEntity: (id) =>
            resolveEntityFromCache(params.contentEntitiesById, id),
          getRelatedContentIds: params.getRelatedContentIds,
        });
  if (!url) {
    return null;
  }
  return {
    url,
    savedUrl: parentEntity.type === "pdf" ? undefined : url,
    selectorId,
  };
};
export function resolveAnnotationMobileMemexOpenTarget(params: {
  entity: SearchResultEntity;
  getActionReferences: () => {
    contentEntitiesById: Record<string, ContentEntity>;
    referencesByContentEntityId: ExtUIContextType["globalState"]["referencesByContentEntityId"];
  };
  currentUserId: string | undefined;
  runtimeConfig: NonNullable<ExtUIContextType["services"]>["runtimeConfig"];
}) {
  if (params.entity.type !== "annotation") {
    return null;
  }
  const actionReferences = params.getActionReferences();
  return getAnnotationMobileMemexOpenTarget({
    annotation: params.entity as AnnotationEntity,
    referenceIds: getContentEntityReferenceIds(
      actionReferences.referencesByContentEntityId[params.entity.id]
        ?.contentEntityIds,
    ),
    contentEntitiesById: actionReferences.contentEntitiesById,
    userId: params.currentUserId,
    runtimeConfig: params.runtimeConfig,
    getRelatedContentIds: (id) =>
      getContentEntityReferenceIds(
        actionReferences.referencesByContentEntityId[id]?.contentEntityIds,
      ),
  });
}
