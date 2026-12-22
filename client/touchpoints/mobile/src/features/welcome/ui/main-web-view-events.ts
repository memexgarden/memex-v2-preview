import type {
  WebViewErrorEvent,
  WebViewHttpErrorEvent,
  WebViewNavigation,
  WebViewNavigationEvent,
  WebViewOpenWindowEvent,
  WebViewRenderProcessGoneEvent,
} from "react-native-webview/lib/WebViewTypes";
import {
  MOBILE_BROWSER_NAVIGATION_STATE_MESSAGE_TYPE,
  type MobileBrowserNavigationStateMessage,
} from "@app/common/features/mobile-browser/mobile-browser-bridge";
import {
  shouldBlockMobileWebViewExternalAppNavigation,
  shouldOpenUrlInMobileWebViewBrowser,
} from "./mobile-webview-bridge";
import {
  isMobileDashboardUrl,
  resolveMobileViewerDestinationUrl,
  updateMobileDashboardReturnState,
} from "./mobile-navigation-stack";
import { isSameOriginAsDashboard } from "../utils/web-view-urls";
import { MAIN_WEBVIEW_READY_FALLBACK_TIMEOUT_MS } from "./welcome-screen-helpers";
import type { WelcomeScreenContext } from "./welcome-screen-sessions";
import { getMobileDashboardUrl } from "./native-session-values";
import {
  setIsMainWebViewLoading,
  setIsWebViewLoaded,
} from "./welcome-screen-state-updates";
import { captureMobileWebViewError } from "./web-view-error-reports";
import {
  clearMainWebViewReadyFallbackTimeout,
  handleMainWebViewStartupFailure,
  isMainWebViewOnAuthRoute,
  openUrlInMainWebView,
  refreshDashboardAfterLinkSave,
} from "./main-web-view-navigation";
import { openUrlInChildWebView } from "./child-web-view-page";
import { handleAuthWebViewOpenWindow } from "./auth-web-view-events";

export const handleWebViewLoadEnd = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "getInputs" | "getState" | "setState" | "main"
  >,
  event: WebViewNavigationEvent | WebViewErrorEvent,
) => {
  const loadedUrl = event.nativeEvent.url;
  deps.main.mainWebViewNativeUrl = loadedUrl;
  const isDashboard = isMobileDashboardUrl({
    url: loadedUrl,
    dashboardUrl: getMobileDashboardUrl(deps),
  });
  if (!isDashboard) {
    deps.main.dashboardCanConsumeBack = false;
  }
  // A new document starts without overlays.
  deps.main.mainWebViewHasOpenOverlay = false;
  deps.main.latestMainNavigationState = {
    type: MOBILE_BROWSER_NAVIGATION_STATE_MESSAGE_TYPE,
    url: loadedUrl,
    canGoBack: event.nativeEvent.canGoBack,
    canGoForward: event.nativeEvent.canGoForward,
  };
  deps.main.dashboardReturnState = updateMobileDashboardReturnState({
    state: deps.main.dashboardReturnState,
    navigationUrl: loadedUrl,
  });
  setIsWebViewLoaded(deps, true);
  const isErrorEvent = "code" in event.nativeEvent;
  const shouldWaitForWebFirstPaint =
    !isErrorEvent &&
    deps.getState().isMainWebViewLoading &&
    isSameOriginAsDashboard(loadedUrl, getMobileDashboardUrl(deps));
  if (shouldWaitForWebFirstPaint) {
    if (deps.main.mainWebViewReadyFallbackTimeout == null) {
      deps.main.mainWebViewReadyFallbackTimeout = setTimeout(() => {
        deps.main.mainWebViewReadyFallbackTimeout = null;
        setIsMainWebViewLoading(deps, false);
      }, MAIN_WEBVIEW_READY_FALLBACK_TIMEOUT_MS);
    }
  } else {
    clearMainWebViewReadyFallbackTimeout(deps);
    setIsMainWebViewLoading(deps, false);
  }
  refreshDashboardAfterLinkSave(deps);
};
export const handleNavigationStateChange = (
  deps: Pick<WelcomeScreenContext, "services" | "main">,
  navigationState: WebViewNavigation,
) => {
  deps.main.mainWebViewNativeUrl = navigationState.url;
  const message: MobileBrowserNavigationStateMessage = {
    type: MOBILE_BROWSER_NAVIGATION_STATE_MESSAGE_TYPE,
    url: navigationState.url,
    canGoBack: navigationState.canGoBack,
    canGoForward: navigationState.canGoForward,
  };
  if (
    !isMobileDashboardUrl({
      url: navigationState.url,
      dashboardUrl: getMobileDashboardUrl(deps),
    })
  ) {
    deps.main.dashboardCanConsumeBack = false;
  }
  deps.main.latestMainNavigationState = message;
  deps.main.dashboardReturnState = updateMobileDashboardReturnState({
    state: deps.main.dashboardReturnState,
    navigationUrl: navigationState.url,
  });
};
export const handleOpenWindow = (
  deps: Pick<
    WelcomeScreenContext,
    | "services"
    | "globalLogic"
    | "getInputs"
    | "getState"
    | "setState"
    | "getSignal"
    | "registerCleanup"
    | "child"
    | "main"
    | "runtime"
    | "save"
  >,
  event: WebViewOpenWindowEvent,
) => {
  const targetUrl = event.nativeEvent.targetUrl;
  if (!targetUrl) {
    return;
  }
  if (shouldBlockMobileWebViewExternalAppNavigation(targetUrl)) {
    return;
  }
  if (isMainWebViewOnAuthRoute(deps)) {
    handleAuthWebViewOpenWindow(deps, event);
    return;
  }
  if (shouldOpenUrlInMobileWebViewBrowser(targetUrl)) {
    const currentMainWebViewUrl =
      deps.main.latestMainNavigationState?.url ??
      deps.getState().currentWebViewUrl;
    const viewerDestinationUrl = resolveMobileViewerDestinationUrl({
      url: targetUrl,
      dashboardUrl: getMobileDashboardUrl(deps),
    });
    if (viewerDestinationUrl) {
      openUrlInMainWebView(deps, viewerDestinationUrl, {
        returnToDashboard: true,
      });
      return;
    }
    if (
      currentMainWebViewUrl != null &&
      isMobileDashboardUrl({
        url: currentMainWebViewUrl,
        dashboardUrl: getMobileDashboardUrl(deps),
      })
    ) {
      openUrlInChildWebView(deps, targetUrl);
      return;
    }
    openUrlInMainWebView(deps, targetUrl);
    return;
  }
};
export const handleMainWebViewError = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "getState" | "setState" | "main"
  >,
  event: WebViewErrorEvent,
) => {
  captureMobileWebViewError(
    deps,
    `main-webview:error:${event.nativeEvent.code}`,
    new Error("Main WebView error"),
  );
  handleMainWebViewStartupFailure(
    deps,
    {
      url: event.nativeEvent.url || deps.getState().currentWebViewUrl || "",
      description: event.nativeEvent.description || "This site did not load.",
    },
    "webview-error",
  );
};
export const handleMainWebViewHttpError = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "getState" | "setState" | "main"
  >,
  event: WebViewHttpErrorEvent,
) => {
  captureMobileWebViewError(
    deps,
    `main-webview:http-error:${event.nativeEvent.statusCode}`,
    new Error("Main WebView HTTP error"),
  );
  handleMainWebViewStartupFailure(
    deps,
    {
      url: event.nativeEvent.url || deps.getState().currentWebViewUrl || "",
      description: `This site returned HTTP ${event.nativeEvent.statusCode}.`,
    },
    "webview-http-error",
  );
};
export const handleMainWebViewRenderProcessGone = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "getState" | "setState" | "main"
  >,
  event: WebViewRenderProcessGoneEvent,
) => {
  captureMobileWebViewError(
    deps,
    `main-webview:render-process-gone:${event.nativeEvent.didCrash ? "crash" : "killed"}`,
    new Error("Main WebView render process gone"),
  );
  handleMainWebViewStartupFailure(
    deps,
    {
      url: deps.getState().currentWebViewUrl || "",
      description: "The embedded browser process stopped.",
    },
    "webview-render-process-gone",
  );
};
