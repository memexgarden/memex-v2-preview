import type { ReaderSidebarContent } from "@/features/reader-sidebar/types";
import { extractYoutubeIdFromUrl } from "@app/common/features/social-media/utils/youtube-url";
import {
  getViewerToolModeForSharedLinkMode,
  normalizeSharedLinkUrlMode,
  type SharedLinkUrlMode,
} from "@app/common/features/core/utils/content/shared-link-url";
import { buildViewerSidebarRequest } from "../utils/viewer-sidebar-adapter";
import type { ViewerYoutubeToolMode } from "../types";

function parseViewerYoutubeToolMode(
  value: string | null,
): ViewerYoutubeToolMode | null {
  if (value === "transcript" || value === "transcribe") {
    return "transcript";
  }

  return value === "summary" || value === "notes" ? value : null;
}

export function getViewerRouteState({
  searchParams,
  routeContentId,
  routeUrl,
  routeSelectorId,
  routeMode,
  sharedContentId,
  sharedToolMode,
  isMobilePhone,
}: {
  searchParams: URLSearchParams;
  routeContentId: string | undefined;
  routeUrl: string | undefined;
  routeSelectorId: string | undefined;
  routeMode: SharedLinkUrlMode | undefined;
  sharedContentId: string | undefined;
  sharedToolMode: ViewerYoutubeToolMode | undefined;
  isMobilePhone: boolean;
}) {
  const contentId =
    sharedContentId ??
    routeContentId ??
    searchParams.get("contentId")?.trim() ??
    null;
  const url = routeUrl ?? searchParams.get("url")?.trim() ?? null;
  const selectorId = routeSelectorId ?? searchParams.get("selectorId");
  const demoId = searchParams.get("demo")?.trim() || null;
  const sidebarMode =
    routeMode === "ask" || searchParams.get("sidebarMode") === "ai-chat"
      ? "agent-chat"
      : null;
  const routeToolMode = routeMode
    ? getViewerToolModeForSharedLinkMode(routeMode)
    : null;
  const queryToolMode = getViewerToolModeForSharedLinkMode(
    normalizeSharedLinkUrlMode(searchParams.get("mode"), "notes"),
  );
  const toolMode =
    sharedToolMode ??
    routeToolMode ??
    parseViewerYoutubeToolMode(searchParams.get("toolMode")) ??
    (searchParams.has("mode") ? queryToolMode : null);
  const initialTranscriptReaderContent: ReaderSidebarContent | null =
    toolMode !== "transcript" || url == null
      ? null
      : (() => {
          const videoId = extractYoutubeIdFromUrl(url);
          return videoId
            ? {
                type: "youtube-transcript" as const,
                videoId,
                sourceUrl: url,
              }
            : null;
        })();
  const shouldDeferViewerAutoSaveToTranscriptReader =
    initialTranscriptReaderContent != null;
  const explicitOpenSidebarParam = searchParams.get("openSidebar");
  const agentSessionId = searchParams.get("agentSessionId")?.trim() || null;
  const chatThreadId = searchParams.get("chatThreadId")?.trim() || null;
  const hasExplicitSidebarRouteIntent =
    toolMode != null ||
    sidebarMode != null ||
    agentSessionId != null ||
    chatThreadId != null;
  const shouldOpenSidebarInitially =
    explicitOpenSidebarParam === "true" ||
    (explicitOpenSidebarParam !== "false" &&
      (!isMobilePhone || hasExplicitSidebarRouteIntent));
  const initialSidebarRequest = buildViewerSidebarRequest({
    shouldOpenSidebar: shouldOpenSidebarInitially,
    toolMode,
    sidebarMode,
    agentSessionId,
    chatThreadId,
    transcriptReaderContent: initialTranscriptReaderContent,
  });
  const initialSidebarDefaultTab: "notes" | "agent-chat" | "reader" =
    initialSidebarRequest?.kind === "agent-chat" ||
    initialSidebarRequest?.kind === "summary"
      ? "agent-chat"
      : initialSidebarRequest?.kind === "transcript"
        ? "reader"
        : "notes";

  return {
    contentId,
    url,
    selectorId,
    demoId,
    toolMode,
    shouldDeferViewerAutoSaveToTranscriptReader,
    shouldOpenSidebarInitially,
    initialSidebarRequest,
    initialSidebarDefaultTab,
  };
}
