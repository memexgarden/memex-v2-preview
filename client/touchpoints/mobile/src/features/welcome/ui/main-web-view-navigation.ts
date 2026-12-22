import type { WebViewMessageEvent } from "react-native-webview/lib/WebViewTypes";
import { type MobileImageFullscreenRequestMessage } from "@app/common/features/mobile-browser/mobile-browser-bridge";
import {
  createMobileDashboardReturnState,
  isMobileDashboardUrl,
} from "./mobile-navigation-stack";
import { isHttpUrl, isSameOriginAsDashboard } from "../utils/web-view-urls";
import { MainWebViewErrorState } from "../utils/web-view-state-types";
import { withoutAuthSessionFragment } from "../utils/mobile-auth-urls";
import type { WelcomeScreenContext } from "./welcome-screen-sessions";
import {
  getMobileAuthUrl,
  getMobileDashboardUrl,
} from "./native-session-values";
import {
  setCurrentWebViewUrl,
  setImageFullscreenState,
  setIsMainWebViewLoading,
  setIsWebViewLoaded,
  setMainWebViewError,
} from "./welcome-screen-state-updates";

export const clearMainWebViewReadyFallbackTimeout = (
  deps: Pick<WelcomeScreenContext, "main">,
) => {
  if (deps.main.mainWebViewReadyFallbackTimeout) {
    clearTimeout(deps.main.mainWebViewReadyFallbackTimeout);
    deps.main.mainWebViewReadyFallbackTimeout = null;
  }
};
export const handleMainWebViewStartupFailure = (
  deps: Pick<WelcomeScreenContext, "getState" | "setState" | "main">,
  errorState: MainWebViewErrorState,
  _reason: string,
) => {
  clearMainWebViewReadyFallbackTimeout(deps);
  setMainWebViewError(deps, errorState);
  setIsMainWebViewLoading(deps, false);
};
export const isMainWebViewOnAuthRoute = (
  deps: Pick<WelcomeScreenContext, "getState">,
) => {
  const currentWebViewUrl = deps.getState().currentWebViewUrl;
  if (!currentWebViewUrl) {
    return false;
  }

  try {
    const url = new URL(currentWebViewUrl);
    return url.pathname.replace(/\/+$/, "") === "/auth";
  } catch {
    return false;
  }
};
export const openUrlInMainWebView = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "getState" | "setState" | "main"
  >,
  requestedUrl: string,
  options: {
    returnToDashboard?: boolean;
  } = {},
) => {
  // A Memex page signs in with a session in its URL fragment.
  const url = withoutAuthSessionFragment(requestedUrl);
  clearMainWebViewReadyFallbackTimeout(deps);
  deps.main.dashboardReturnState = createMobileDashboardReturnState({
    dashboardUrl: getMobileDashboardUrl(deps),
    openedUrl: url,
    returnToDashboard: options.returnToDashboard,
  });
  deps.main.dashboardCanConsumeBack = false;
  deps.main.mainWebViewHasOpenOverlay = false;
  deps.main.isMainWebViewBridgeReady = false;
  deps.main.mainWebViewNativeUrl = null;
  setMainWebViewError(deps, null);
  setIsWebViewLoaded(deps, false);
  setIsMainWebViewLoading(deps, true);
  setCurrentWebViewUrl(deps, url);
};
export const handleMainWebViewReady = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "getInputs" | "getState" | "setState" | "main"
  >,
) => {
  clearMainWebViewReadyFallbackTimeout(deps);
  setIsWebViewLoaded(deps, true);
  setIsMainWebViewLoading(deps, false);
  refreshDashboardAfterLinkSave(deps);
};
export const openDashboardInMainWebView = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "getState" | "setState" | "main"
  >,
) => {
  openUrlInMainWebView(deps, getMobileDashboardUrl(deps));
};
export const openAuthInMainWebView = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "getState" | "setState" | "main"
  >,
) => {
  openUrlInMainWebView(deps, getMobileAuthUrl(deps));
};
export const ensureDashboardInMainWebView = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "getInputs" | "getState" | "setState" | "main"
  >,
) => {
  const currentWebViewUrl = deps.getState().currentWebViewUrl;
  if (
    currentWebViewUrl &&
    isMobileDashboardUrl({
      url: currentWebViewUrl,
      dashboardUrl: getMobileDashboardUrl(deps),
    })
  ) {
    refreshDashboardAfterLinkSave(deps);
    return;
  }
  // Opening a fresh dashboard already fetches the latest saved links.
  deps.main.pendingDashboardRefreshAfterLinkSave = false;
  openDashboardInMainWebView(deps);
};
export const refreshDashboardAfterLinkSave = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "getInputs" | "getState" | "setState" | "main"
  >,
) => {
  const webView = deps.getInputs().webViewRef.current;
  if (
    !deps.main.pendingDashboardRefreshAfterLinkSave ||
    deps.getState().sharedSavePage != null ||
    deps.getState().childWebViewState != null ||
    !isMainWebViewOnDashboard(deps) ||
    !deps.getState().isWebViewLoaded ||
    !webView
  ) {
    return;
  }
  // Coalesce saves that finish while the dashboard is already reloading.
  deps.main.pendingDashboardRefreshAfterLinkSave = false;
  deps.main.dashboardCanConsumeBack = false;
  deps.main.mainWebViewHasOpenOverlay = false;
  deps.main.isMainWebViewBridgeReady = false;
  setIsWebViewLoaded(deps, false);
  setIsMainWebViewLoading(deps, true);
  webView.reload();
};
export const isMainWebViewOnDashboard = (
  deps: Pick<WelcomeScreenContext, "services" | "getState">,
) => {
  const currentWebViewUrl = deps.getState().currentWebViewUrl;
  return (
    currentWebViewUrl != null &&
    isMobileDashboardUrl({
      url: currentWebViewUrl,
      dashboardUrl: getMobileDashboardUrl(deps),
    })
  );
};
export const handleImageFullscreenRequest = (
  deps: Pick<WelcomeScreenContext, "getState" | "setState">,
  message: MobileImageFullscreenRequestMessage,
) => {
  setImageFullscreenState(deps, {
    url: message.url,
    altText: message.altText,
  });
};
/**
 * Whether a main web view message comes from a Memex page: the sending
 * frame and the top-level page, as native events report it, are on the
 * instance origin. The main view also shows other sites.
 */
export function isTrustedMainWebViewMessage(
  deps: Pick<WelcomeScreenContext, "services" | "getState" | "main">,
  event: WebViewMessageEvent,
): boolean {
  const topLevelUrl =
    deps.main.mainWebViewNativeUrl ?? deps.getState().currentWebViewUrl;
  return (
    topLevelUrl != null &&
    isSameOriginAsDashboard(
      event.nativeEvent.url,
      getMobileDashboardUrl(deps),
    ) &&
    isSameOriginAsDashboard(topLevelUrl, getMobileDashboardUrl(deps))
  );
}
/** Memex pages open only web links outside the app. */
export function openExternalHttpUrl(
  deps: Pick<WelcomeScreenContext, "services">,
  url: string,
) {
  if (!isHttpUrl(url)) {
    return;
  }
  void deps.services.nativeLinking.openUrl(url);
}
