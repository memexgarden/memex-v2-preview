import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { extractYoutubeIdFromUrl } from "@app/common/features/social-media/utils/youtube-url";
import { getCurrentViewerYoutubeInjectionIntegration } from "@/features/core/utils/youtube-injection-integration";
import {
  type CachedContentEntity,
  resolveCurrentContentEntity,
} from "@/features/core/utils/content-entity-cache";
import { isMemexTutorialPage } from "@/features/core/utils/memex-url-utils";
import {
  hasViewerYoutubeEmbedSurfaceMarker,
  isLandingYoutubeDemoInjectionSurfaceInDocument,
  isMobileYoutubeInjectionDevice,
  isYoutubeInjectionPage,
  isYoutubeVideoEntityType,
} from "../../utils/youtube-injection-surface";
import { getCurrentRuntimeVersion } from "./youtube-runtime-version";
import type { YouTubeInjectionCore } from "./youtube-injection-types";

export type YoutubeInjectionPage = ReturnType<
  typeof createYoutubeInjectionPage
>;

/**
 * Reads the page that the YouTube injection is on: its document, its source
 * URL, its kind of surface and its current content entity. It keeps no state.
 */
export function createYoutubeInjectionPage(
  ctx: Pick<YouTubeInjectionCore, "deps" | "getInputs">,
) {
  const getViewerIntegration = () =>
    getCurrentViewerYoutubeInjectionIntegration();

  const getViewerActionBarMountPoint = () => {
    const mountPoint = ctx.getInputs().viewerActionBarMountPoint;
    if (!mountPoint?.isConnected) {
      return null;
    }

    return mountPoint;
  };

  const getDocument = () =>
    getViewerActionBarMountPoint()?.ownerDocument ??
    getViewerIntegration()?.ownerDocument ??
    document;

  const getSourceUrl = () =>
    ctx.getInputs().viewerSourceUrl ??
    getViewerIntegration()?.sourceUrl ??
    window.location.href;

  const isYoutubePage = () =>
    isYoutubeInjectionPage({
      deviceInfo: ctx.deps.globalLogic.state.deviceInfo,
      viewerSourceUrl: ctx.getInputs().viewerSourceUrl,
    });

  const isLandingDemoPage = () =>
    isLandingYoutubeDemoInjectionSurfaceInDocument(
      getDocument(),
      getSourceUrl(),
    );

  const isViewerEmbedPage = () => {
    if (getViewerActionBarMountPoint()) {
      return true;
    }

    return (
      getViewerIntegration() != null &&
      hasViewerYoutubeEmbedSurfaceMarker(getDocument())
    );
  };

  const getCurrentContentEntity = (): CachedContentEntity | undefined => {
    const resolved = resolveCurrentContentEntity(ctx.deps.globalLogic.state);
    if (resolved) {
      return resolved;
    }

    const rawCurrentContentEntity = ctx.deps.globalLogic.state
      .currentContentEntity as unknown;
    if (
      typeof rawCurrentContentEntity === "object" &&
      rawCurrentContentEntity != null &&
      "id" in rawCurrentContentEntity &&
      typeof rawCurrentContentEntity.id === "string"
    ) {
      return rawCurrentContentEntity as CachedContentEntity;
    }

    return undefined;
  };

  const findActiveEditorId = (prefix: string) =>
    [
      ctx.deps.globalLogic.state.activeEditorId,
      ctx.deps.globalLogic.state.lastActiveEditorId,
    ].find((editorId) => editorId?.startsWith(prefix)) ?? null;

  return {
    getViewerIntegration,
    getViewerActionBarMountPoint,
    getDocument,
    getSourceUrl,
    isYoutubePage,
    isLandingDemoPage,
    isViewerEmbedPage,
    getCurrentContentEntity,
    getRuntimeVersion: () =>
      getCurrentRuntimeVersion(ctx.deps.services.webExtension),
    isTutorialPage: () => isMemexTutorialPage(getSourceUrl()),
    isEmbedSurface: () => isLandingDemoPage() || isViewerEmbedPage(),
    isMobile: () =>
      isMobileYoutubeInjectionDevice(ctx.deps.globalLogic.state.deviceInfo),
    getDesktopPlayerMountAnchor: () =>
      getDocument().querySelector("ytd-watch-flexy #player, #player"),
    getActiveNotesEditorId: () => findActiveEditorId("notes-list-"),
    hasActiveAIChat: () => findActiveEditorId("agent-chat-") != null,
    isAdShowing: (): boolean => {
      if (!isYoutubePage()) {
        return false;
      }
      const doc = getDocument();
      const player =
        doc.getElementById("movie_player") ??
        doc.getElementById("shorts-player");
      if (!player) {
        return false;
      }
      return (
        player.classList.contains("ad-showing") ||
        player.classList.contains("ad-interrupting")
      );
    },
  };
}

/** The YouTube video id of an entity, or undefined for other entity types. */
export function getYoutubeEntityVideoId(
  entity:
    | ContentEntity
    | (CachedContentEntity & {
        external_id?: string | null;
        url?: string | null;
      }),
): string | undefined {
  if (!isYoutubeVideoEntityType(entity.type)) {
    return undefined;
  }

  if (typeof entity.external_id === "string" && entity.external_id) {
    return entity.external_id;
  }

  return extractYoutubeIdFromUrl(entity.url ?? "") ?? entity.id;
}
