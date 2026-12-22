import type { WebViewMessageEvent } from "react-native-webview/lib/WebViewTypes";
import { type MobileImageFullscreenRequestMessage } from "@app/common/features/mobile-browser/mobile-browser-bridge";
import {
  createMobileDashboardReturnState,
  isMobileDashboardUrl,
} from "./mobile-navigation-stack";
import { isHttpUrl, isSameOriginAsDashboard } from "../utils/web-view-urls";
import { MainWebViewErrorState } from "../utils/web-view-state-types";
import { withoutAuthSessionFragment } from "../utils/mobile-auth-urls";
import type { WelcomeScreenDeps } from "./welcome-screen-sessions";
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

/** Navigation, readiness and trust of the main web view. */
export type MainWebViewNavigationDeps = WelcomeScreenDeps<
  "getInputs" | "getState" | "services" | "setState",
  "main"
>;

export const clearMainWebViewReadyFallbackTimeout = (
  deps: MainWebViewNavigationDeps,
) => {
  if (deps.main.mainWebViewReadyFallbackTimeout) {
    clearTimeout(deps.main.mainWebViewReadyFallbackTimeout);
    deps.main.mainWebViewReadyFallbackTimeout = null;
  }
};
export const handleMainWebViewStartupFailure = (
  deps: MainWebViewNavigationDeps,
  errorState: MainWebViewErrorState,
  _reason: string,
) => {
  clearMainWebViewReadyFallbackTimeout(deps);
  setMainWebViewError(deps.base, errorState);
  setIsMainWebViewLoading(deps.base, false);
};
export const isMainWebViewOnAuthRoute = (deps: MainWebViewNavigationDeps) => {
  const currentWebViewUrl = deps.base.getState().currentWebViewUrl;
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
  deps: MainWebViewNavigationDeps,
  requestedUrl: string,
  options: {
    returnToDashboard?: boolean;
  } = {},
) => {
  // A Memex page signs in with a session in its URL fragment.
  const url = withoutAuthSessionFragment(requestedUrl);
  clearMainWebViewReadyFallbackTimeout(deps);
  deps.main.dashboardReturnState = createMobileDashboardReturnState({
    dashboardUrl: getMobileDashboardUrl(deps.base),
    openedUrl: url,
    returnToDashboard: options.returnToDashboard,
  });
  deps.main.dashboardCanConsumeBack = false;
  deps.main.mainWebViewHasOpenOverlay = false;
  deps.main.isMainWebViewBridgeReady = false;
  deps.main.mainWebViewNativeUrl = null;
  setMainWebViewError(deps.base, null);
  setIsWebViewLoaded(deps.base, false);
  setIsMainWebViewLoading(deps.base, true);
  setCurrentWebViewUrl(deps.base, url);
};
export const handleMainWebViewReady = (deps: MainWebViewNavigationDeps) => {
  clearMainWebViewReadyFallbackTimeout(deps);
  setIsWebViewLoaded(deps.base, true);
  setIsMainWebViewLoading(deps.base, false);
  refreshDashboardAfterLinkSave(deps);
};
export const openDashboardInMainWebView = (deps: MainWebViewNavigationDeps) => {
  openUrlInMainWebView(deps, getMobileDashboardUrl(deps.base));
};
export const openAuthInMainWebView = (deps: MainWebViewNavigationDeps) => {
  openUrlInMainWebView(deps, getMobileAuthUrl(deps.base));
};
export const ensureDashboardInMainWebView = (
  deps: MainWebViewNavigationDeps,
) => {
  const currentWebViewUrl = deps.base.getState().currentWebViewUrl;
  if (
    currentWebViewUrl &&
    isMobileDashboardUrl({
      url: currentWebViewUrl,
      dashboardUrl: getMobileDashboardUrl(deps.base),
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
  deps: MainWebViewNavigationDeps,
) => {
  const webView = deps.base.getInputs().webViewRef.current;
  if (
    !deps.main.pendingDashboardRefreshAfterLinkSave ||
    deps.base.getState().sharedSavePage != null ||
    deps.base.getState().childWebViewState != null ||
    !isMainWebViewOnDashboard(deps) ||
    !deps.base.getState().isWebViewLoaded ||
    !webView
  ) {
    return;
  }
  // Coalesce saves that finish while the dashboard is already reloading.
  deps.main.pendingDashboardRefreshAfterLinkSave = false;
  deps.main.dashboardCanConsumeBack = false;
  deps.main.mainWebViewHasOpenOverlay = false;
  deps.main.isMainWebViewBridgeReady = false;
  setIsWebViewLoaded(deps.base, false);
  setIsMainWebViewLoading(deps.base, true);
  webView.reload();
};
export const isMainWebViewOnDashboard = (deps: MainWebViewNavigationDeps) => {
  const currentWebViewUrl = deps.base.getState().currentWebViewUrl;
  return (
    currentWebViewUrl != null &&
    isMobileDashboardUrl({
      url: currentWebViewUrl,
      dashboardUrl: getMobileDashboardUrl(deps.base),
    })
  );
};
export const handleImageFullscreenRequest = (
  deps: MainWebViewNavigationDeps,
  message: MobileImageFullscreenRequestMessage,
) => {
  setImageFullscreenState(deps.base, {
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
  deps: MainWebViewNavigationDeps,
  event: WebViewMessageEvent,
): boolean {
  const topLevelUrl =
    deps.main.mainWebViewNativeUrl ?? deps.base.getState().currentWebViewUrl;
  return (
    topLevelUrl != null &&
    isSameOriginAsDashboard(
      event.nativeEvent.url,
      getMobileDashboardUrl(deps.base),
    ) &&
    isSameOriginAsDashboard(topLevelUrl, getMobileDashboardUrl(deps.base))
  );
}
/** Memex pages open only web links outside the app. */
export function openExternalHttpUrl(
  deps: MainWebViewNavigationDeps,
  url: string,
) {
  if (!isHttpUrl(url)) {
    return;
  }
  void deps.base.services.nativeLinking.openUrl(url);
}
