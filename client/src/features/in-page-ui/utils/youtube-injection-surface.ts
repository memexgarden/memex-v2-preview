import type { YoutubeVideoContentType } from "@app/common/features/page-interactions/types";
import { getCurrentViewerYoutubeInjectionIntegration } from "@/features/core/utils/youtube-injection-integration";
import { isMemexLandingYoutubeDemoPage } from "@/features/core/utils/memex-url-utils";
import {
  MAX_PLAYBACK_SPEED,
  MIN_PLAYBACK_SPEED,
  PLAYBACK_SPEED_STEP,
} from "../ui/youtube-injections/constants";

const LANDING_YOUTUBE_DEMO_SURFACE_MARKER_NAME = "memex-youtube-demo-surface";
const LANDING_YOUTUBE_DEMO_SURFACE_MARKER_VALUE = "landing-viewer";
const VIEWER_YOUTUBE_EMBED_SURFACE_MARKER_VALUE = "tool-viewer";

/** The device fields that select the mobile YouTube injection. */
export type YoutubeInjectionDeviceInfo =
  | {
      isMobileAppWebView?: boolean;
      presentation?: string;
      isMobilePreview?: boolean;
    }
  | null
  | undefined;

export function isYoutubeVideoEntityType(
  type: unknown,
): type is YoutubeVideoContentType {
  return type === "youtube" || type === "youtubeShorts";
}

/** Clamps a speed to the allowed range and rounds it to the speed step. */
export function normalizePlaybackSpeed(speed: number) {
  const clampedSpeed = Math.min(
    MAX_PLAYBACK_SPEED,
    Math.max(MIN_PLAYBACK_SPEED, speed),
  );

  return Math.round(clampedSpeed / PLAYBACK_SPEED_STEP) * PLAYBACK_SPEED_STEP;
}

export function isMobileYoutubeInjectionDevice(
  deviceInfo: YoutubeInjectionDeviceInfo,
) {
  return (
    (deviceInfo?.isMobileAppWebView === true &&
      deviceInfo.presentation === "touch") ||
    deviceInfo?.isMobilePreview === true
  );
}

export function isLandingYoutubeDemoInjectionSurface(): boolean {
  if (typeof window === "undefined") {
    return false;
  }

  return isLandingYoutubeDemoInjectionSurfaceInDocument(
    document,
    window.location.href,
  );
}

export function isLandingYoutubeDemoInjectionSurfaceInDocument(
  doc: Document,
  sourceUrl: string,
): boolean {
  if (isMemexLandingYoutubeDemoPage(sourceUrl)) {
    return true;
  }

  const marker = doc.querySelector(
    `meta[name="${LANDING_YOUTUBE_DEMO_SURFACE_MARKER_NAME}"]`,
  );
  if (
    marker?.getAttribute("content") ===
    LANDING_YOUTUBE_DEMO_SURFACE_MARKER_VALUE
  ) {
    return true;
  }

  return (
    doc.body?.dataset.memexYoutubeDemoSurface ===
    LANDING_YOUTUBE_DEMO_SURFACE_MARKER_VALUE
  );
}

function hasYoutubeSurfaceMarker(doc: Document, value: string): boolean {
  const marker = doc.querySelector(
    `meta[name="${LANDING_YOUTUBE_DEMO_SURFACE_MARKER_NAME}"]`,
  );
  if (marker?.getAttribute("content") === value) {
    return true;
  }

  return doc.body?.dataset.memexYoutubeDemoSurface === value;
}

export function hasViewerYoutubeEmbedSurfaceMarker(doc: Document): boolean {
  return hasYoutubeSurfaceMarker(
    doc,
    VIEWER_YOUTUBE_EMBED_SURFACE_MARKER_VALUE,
  );
}

function getYoutubeInjectionLocation(viewerSourceUrl?: string) {
  const sourceUrl =
    getCurrentViewerYoutubeInjectionIntegration()?.sourceUrl ?? viewerSourceUrl;
  if (!sourceUrl) return window.location;
  try {
    const parsedUrl = new URL(sourceUrl);
    return {
      href: sourceUrl,
      hostname: parsedUrl.hostname,
      pathname: parsedUrl.pathname,
    };
  } catch {
    return window.location;
  }
}

export function isYoutubeInjectionPage(params: {
  deviceInfo: YoutubeInjectionDeviceInfo;
  viewerSourceUrl?: string;
}): boolean {
  const location = getYoutubeInjectionLocation(params.viewerSourceUrl);
  const hostname = location.hostname.toLowerCase();
  const mobile = isMobileYoutubeInjectionDevice(params.deviceInfo);
  return (
    hostname === "youtu.be" ||
    hostname.endsWith(".youtu.be") ||
    ((hostname === "youtube.com" || hostname.endsWith(".youtube.com")) &&
      (location.pathname.startsWith("/watch") ||
        location.pathname.startsWith("/shorts") ||
        (mobile && location.pathname.startsWith("/embed"))))
  );
}

/** The element of the mobile YouTube page that holds the video player. */
export function getMobileYoutubePlayerContainer(
  document: Document,
): HTMLElement | null {
  const selectors = [
    "#player-container-id",
    ".player-container.sticky-player",
    ".player-container",
    "ytm-player",
    "ytm-watch-player-renderer",
  ];

  for (const selector of selectors) {
    const target = document.querySelector(selector);
    if (target instanceof HTMLElement && document.contains(target)) {
      return target;
    }
  }

  const video = document.querySelector("video");
  if (!(video instanceof HTMLElement) || !document.contains(video)) {
    return null;
  }

  const playerAncestor = video.closest(
    "#player-container-id, .player-container, ytm-player, ytm-watch-player-renderer, .html5-video-player",
  );
  if (playerAncestor instanceof HTMLElement) {
    return playerAncestor;
  }

  return video.parentElement;
}
