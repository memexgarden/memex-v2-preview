import type { MobileBrowserNavigationStateMessage } from "@app/common/features/mobile-browser/mobile-browser-bridge";

export type MobileDashboardReturnState = {
  dashboardUrl: string;
  openedUrl: string;
  currentUrl: string;
};

export type MobileBackAction =
  "dashboard" | "go-back" | "open-dashboard" | "allow-system";

function getComparableUrl(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return url.trim();
  }
}

function getParsedUrl(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

function isLocalMemexHost(parsedUrl: URL): boolean {
  return (
    parsedUrl.hostname === "localhost" ||
    parsedUrl.hostname === "127.0.0.1" ||
    parsedUrl.hostname === "0.0.0.0" ||
    parsedUrl.hostname === "10.0.2.2" ||
    parsedUrl.hostname === "::1"
  );
}

function isKnownMemexOriginPair(params: {
  url: URL;
  dashboardUrl: URL;
}): boolean {
  if (params.url.origin === params.dashboardUrl.origin) {
    return true;
  }

  if (isLocalMemexHost(params.url) && isLocalMemexHost(params.dashboardUrl)) {
    return true;
  }

  return (
    params.url.protocol === params.dashboardUrl.protocol &&
    (params.url.hostname === "memex.garden" ||
      params.url.hostname.endsWith(".memex.garden")) &&
    (params.dashboardUrl.hostname === "memex.garden" ||
      params.dashboardUrl.hostname.endsWith(".memex.garden"))
  );
}

export function isMobileDashboardUrl(params: {
  url: string;
  dashboardUrl: string;
}): boolean {
  const parsedUrl = getParsedUrl(params.url);
  const parsedDashboardUrl = getParsedUrl(params.dashboardUrl);

  if (!parsedUrl || !parsedDashboardUrl) {
    return false;
  }

  return (
    parsedUrl.origin === parsedDashboardUrl.origin &&
    parsedUrl.pathname.replace(/\/$/, "") === "/dashboard"
  );
}

function isMobileViewerUrl(params: {
  url: string;
  dashboardUrl: string;
}): boolean {
  const parsedUrl = getParsedUrl(params.url);
  const parsedDashboardUrl = getParsedUrl(params.dashboardUrl);

  if (!parsedUrl || !parsedDashboardUrl) {
    return false;
  }

  return (
    parsedUrl.origin === parsedDashboardUrl.origin &&
    parsedUrl.pathname.replace(/\/$/, "") === "/viewer"
  );
}

function isMobileDashboardViewerUrl(params: {
  url: string;
  dashboardUrl: string;
}): boolean {
  const parsedUrl = getParsedUrl(params.url);
  const parsedDashboardUrl = getParsedUrl(params.dashboardUrl);

  if (!parsedUrl || !parsedDashboardUrl) {
    return false;
  }

  return (
    parsedUrl.origin === parsedDashboardUrl.origin &&
    parsedUrl.pathname.replace(/\/$/, "") === "/dashboard" &&
    parsedUrl.searchParams.get("mobileViewer") === "1"
  );
}

function isMobileViewerDestinationUrl(params: {
  url: string;
  dashboardUrl: string;
}): boolean {
  const parsedUrl = getParsedUrl(params.url);
  const parsedDashboardUrl = getParsedUrl(params.dashboardUrl);

  if (!parsedUrl || !parsedDashboardUrl) {
    return false;
  }

  if (
    !isKnownMemexOriginPair({
      url: parsedUrl,
      dashboardUrl: parsedDashboardUrl,
    })
  ) {
    return false;
  }

  return (
    parsedUrl.pathname.replace(/\/$/, "") === "/dashboard" &&
    parsedUrl.searchParams.get("mobileViewer") === "1"
  );
}

export function resolveMobileViewerDestinationUrl(params: {
  url: string;
  dashboardUrl: string;
}): string | null {
  const parsedUrl = getParsedUrl(params.url);
  const parsedDashboardUrl = getParsedUrl(params.dashboardUrl);

  if (!parsedUrl || !parsedDashboardUrl) {
    return null;
  }

  if (!isMobileViewerDestinationUrl(params)) {
    return null;
  }

  if (parsedUrl.origin !== parsedDashboardUrl.origin) {
    parsedUrl.protocol = parsedDashboardUrl.protocol;
    parsedUrl.hostname = parsedDashboardUrl.hostname;
    parsedUrl.port = parsedDashboardUrl.port;
  }

  return parsedUrl.toString();
}

export function createMobileDashboardReturnState(params: {
  dashboardUrl: string;
  openedUrl: string;
  returnToDashboard?: boolean;
}): MobileDashboardReturnState | null {
  if (params.returnToDashboard !== true) {
    return null;
  }

  return {
    dashboardUrl: params.dashboardUrl,
    openedUrl: params.openedUrl,
    currentUrl: params.openedUrl,
  };
}

export function updateMobileDashboardReturnState(params: {
  state: MobileDashboardReturnState | null;
  navigationUrl: string;
}): MobileDashboardReturnState | null {
  if (!params.state) {
    return null;
  }

  if (
    isMobileDashboardUrl({
      url: params.navigationUrl,
      dashboardUrl: params.state.dashboardUrl,
    })
  ) {
    return null;
  }

  return {
    ...params.state,
    currentUrl: params.navigationUrl,
  };
}

export function resolveMobileBackAction(params: {
  returnState: MobileDashboardReturnState | null;
  navigationState: MobileBrowserNavigationStateMessage | null;
  dashboardUrl: string;
  dashboardCanConsumeBack?: boolean;
}): MobileBackAction {
  const currentUrl =
    params.navigationState?.url ?? params.returnState?.currentUrl ?? "";

  if (
    params.dashboardCanConsumeBack === true &&
    isMobileDashboardUrl({
      url: currentUrl,
      dashboardUrl: params.dashboardUrl,
    })
  ) {
    return "dashboard";
  }

  if (params.returnState) {
    const openedUrl = getComparableUrl(params.returnState.openedUrl);
    const activeUrl = getComparableUrl(currentUrl);

    if (activeUrl !== openedUrl && params.navigationState?.canGoBack) {
      return "go-back";
    }

    return "open-dashboard";
  }

  if (
    currentUrl &&
    (isMobileViewerUrl({
      url: currentUrl,
      dashboardUrl: params.dashboardUrl,
    }) ||
      isMobileDashboardViewerUrl({
        url: currentUrl,
        dashboardUrl: params.dashboardUrl,
      })) &&
    params.navigationState?.canGoBack !== true
  ) {
    return "open-dashboard";
  }

  if (params.navigationState?.canGoBack) {
    return "go-back";
  }

  return "allow-system";
}
