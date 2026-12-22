import type { ShouldStartLoadRequest } from "react-native-webview/lib/WebViewTypes";
import { MOBILE_SIDEBAR_PAGE_PATH } from "@app/common/features/mobile-browser/page-bridge-protocol";
import type { MobilePlatform } from "../services/native-runtime-service";
import type { FailedPageOpenTarget } from "./web-view-state-types";

export const getUrlOrigin = (url: string): string | null => {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
};

export const getResponseHeaders = (
  headers: Headers,
): Record<string, string> => {
  const result: Record<string, string> = {};
  headers.forEach((value, key) => {
    result[key] = value;
  });
  return result;
};

export const getFirstParamValue = (
  value: string | string[] | undefined,
): string | undefined => {
  if (Array.isArray(value)) {
    return value[0];
  }
  return value;
};

export const isHttpUrl = (url: string): boolean => /^https?:\/\//i.test(url);

export const getHostnameFromUrl = (url: string): string | null => {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
};

export const isHostnameMatchingDomain = (
  hostname: string,
  domain: string,
): boolean => hostname === domain || hostname.endsWith(`.${domain}`);

export const isXTwitterUrl = (url: string | null | undefined): boolean => {
  if (!url) {
    return false;
  }

  const hostname = getHostnameFromUrl(url);
  return (
    hostname != null &&
    (isHostnameMatchingDomain(hostname, "x.com") ||
      isHostnameMatchingDomain(hostname, "twitter.com"))
  );
};

export const isYouTubeUrl = (url: string | null | undefined): boolean => {
  if (!url) {
    return false;
  }

  const hostname = getHostnameFromUrl(url);
  return (
    hostname != null &&
    (isHostnameMatchingDomain(hostname, "youtube.com") ||
      isHostnameMatchingDomain(hostname, "youtu.be"))
  );
};

export const getFailedPageOpenTarget = (
  url: string,
  platform: MobilePlatform,
): FailedPageOpenTarget => {
  const hostname = getHostnameFromUrl(url);

  if (
    hostname &&
    (isHostnameMatchingDomain(hostname, "x.com") ||
      isHostnameMatchingDomain(hostname, "twitter.com"))
  ) {
    return { label: "X" };
  }

  if (
    hostname &&
    (isHostnameMatchingDomain(hostname, "youtube.com") ||
      isHostnameMatchingDomain(hostname, "youtu.be"))
  ) {
    return { label: "YouTube" };
  }

  if (
    hostname &&
    (isHostnameMatchingDomain(hostname, "reddit.com") ||
      isHostnameMatchingDomain(hostname, "redd.it"))
  ) {
    return { label: "Reddit" };
  }

  if (hostname && isHostnameMatchingDomain(hostname, "linkedin.com")) {
    return { label: "LinkedIn" };
  }

  if (hostname && isHostnameMatchingDomain(hostname, "tiktok.com")) {
    return { label: "TikTok" };
  }

  if (platform === "ios") {
    return { label: "Safari" };
  }

  return { label: "Browser" };
};

export const isInternalWebViewUrl = (url: string): boolean =>
  /^(about:blank|about:srcdoc|blob:|data:)/i.test(url);

export const isSameOriginAsDashboard = (
  url: string,
  mobileDashboardUrl: string,
): boolean => {
  try {
    return new URL(url).origin === new URL(mobileDashboardUrl).origin;
  } catch {
    return false;
  }
};

export const shouldInjectMobileContentScriptIntoUrl = (
  url: string,
  mobileDashboardUrl: string,
): boolean =>
  isHttpUrl(url) && !isSameOriginAsDashboard(url, mobileDashboardUrl);

export const isTopFrameNavigation = (
  request: ShouldStartLoadRequest,
): boolean => {
  const requestWithTopFrame = request as ShouldStartLoadRequest & {
    isTopFrame?: boolean;
  };
  if (typeof requestWithTopFrame.isTopFrame === "boolean") {
    return requestWithTopFrame.isTopFrame;
  }
  return true;
};

/** Whether a URL is the sidebar view's own page on the instance origin. */
export const isMobileSidebarPageUrl = (
  url: string | null | undefined,
  mobileDashboardUrl: string,
): boolean => {
  if (!url || !isSameOriginAsDashboard(url, mobileDashboardUrl)) {
    return false;
  }
  try {
    const pathname = new URL(url).pathname;
    return (
      pathname === MOBILE_SIDEBAR_PAGE_PATH ||
      `${pathname}/` === MOBILE_SIDEBAR_PAGE_PATH
    );
  } catch {
    return false;
  }
};
