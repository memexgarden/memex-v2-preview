import { MOBILE_DASHBOARD_VIEWER_QUERY_PARAM } from "@/features/core/utils/open-in-viewer";
import { getCardPreview } from "@/features/landing-page/utils/card-preview";
import { getNativeHostEnvironment } from "@/features/core/utils/host-environment";
import {
  getBootstrappedDocumentThemeSync,
  getStoredUIThemeSync,
  resolveUIThemePreference,
  type UITheme,
} from "@/features/ui-theme/utils/ui-theme-bootstrap";
import type { DashboardRoute } from "@/features/dashboard/utils/event-router";
import {
  parseSharedLinkUrl,
  type SharedLinkUrlTarget,
} from "@app/common/features/core/utils/content/shared-link-url";
import type { useLocation } from "react-router-dom";
import { isAuthLikePath } from "./web-app-boot-state";

const DEFAULT_WEBSITE_THEME: UITheme = "dark";

export function getInitialDashboardRouteFromPathname(
  pathname: string,
): DashboardRoute | undefined {
  const normalizedPathname = pathname.replace(/\/+$/, "");
  if (
    normalizedPathname === "/search" ||
    normalizedPathname === "/dashboard/search"
  ) {
    return "search";
  }
  if (
    normalizedPathname === "/ask" ||
    normalizedPathname === "/dashboard/ask"
  ) {
    return "agent-chat";
  }
  return undefined;
}

export function getInitialWebsiteTheme(): UITheme {
  if (typeof window !== "undefined") {
    const embeddedTheme = new URLSearchParams(window.location.search).get(
      "uiTheme",
    );
    if (embeddedTheme === "light" || embeddedTheme === "dark") {
      return embeddedTheme;
    }
  }
  const fallbackTheme =
    typeof window !== "undefined" &&
    getNativeHostEnvironment(window)?.presentation === "touch"
      ? "light"
      : DEFAULT_WEBSITE_THEME;
  return (
    getBootstrappedDocumentThemeSync() ??
    resolveUIThemePreference(getStoredUIThemeSync(), {
      disableSystemThemeDetection: true,
      fallbackTheme,
    })
  );
}

export function getDashboardQuery(search: string) {
  const params = new URLSearchParams(search);
  return {
    sharedToken: params.get("shared")?.trim() || undefined,
    sharedInviteId: params.get("sharedInvite")?.trim() || undefined,
    sharedResourceId: params.get("sharedResourceId")?.trim() || undefined,
    selectedDashboardViewId: params.get("viewId")?.trim() || undefined,
    shouldShowMobileViewerOverlay:
      params.get(MOBILE_DASHBOARD_VIEWER_QUERY_PARAM) === "1",
    opensAdminSettings: params.get("settings") === "admin",
    cardPreview: getCardPreview(search),
  };
}

export function buildSharedTokenInviteRedirectPath(
  search: string,
  token: string,
) {
  const params = new URLSearchParams(search);
  params.delete("shared");
  params.set("key", token);
  return `/invite?${params.toString()}`;
}
export function getSharedLinkTargetFromLocation(
  location: ReturnType<typeof useLocation>,
): SharedLinkUrlTarget | null {
  return parseSharedLinkUrl(
    `${location.pathname}${location.search}${location.hash}`,
  );
}
/** Keeps toasts clear of the controls that a route has at the right edge. */
export function getRouteToastLayout(location: ReturnType<typeof useLocation>): {
  desktopPosition: "bottom-left" | "bottom-right";
  isAboveOverlays: boolean;
} {
  const target = getSharedLinkTargetFromLocation(location);
  const query = getDashboardQuery(location.search);
  const isReader =
    target?.kind === "content" ||
    target?.kind === "externalUrl" ||
    query.shouldShowMobileViewerOverlay ||
    // A shared page opens in the reader; a shared search has no rail at the left.
    query.sharedResourceId != null;
  return {
    // The reader docks its sidebar there, the sign-in page its theme switch.
    desktopPosition:
      isReader || isAuthLikePath(location.pathname.replace(/\/$/, ""))
        ? "bottom-left"
        : "bottom-right",
    // On phones the reader's sheets open over the place of the toasts.
    isAboveOverlays: isReader,
  };
}
export function getParentWindowOrigin(): string {
  if (typeof document === "undefined" || !document.referrer) {
    return window.location.origin;
  }
  try {
    return new URL(document.referrer).origin;
  } catch {
    return window.location.origin;
  }
}
