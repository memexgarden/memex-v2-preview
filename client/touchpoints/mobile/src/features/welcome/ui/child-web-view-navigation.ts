import type {
  ShouldStartLoadRequest,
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
import { resolvePendingSaveUrlForNavigation } from "./mobile-save-url-state";
import { ChildWebViewState } from "../utils/web-view-state-types";
import {
  isInternalWebViewUrl,
  isSameOriginAsDashboard,
  isTopFrameNavigation,
  isXTwitterUrl,
  shouldInjectMobileContentScriptIntoUrl,
} from "../utils/web-view-urls";
import { createMobileDocumentKey } from "./welcome-screen-helpers";
import type { WelcomeScreenDeps } from "./welcome-screen-sessions";
import { getMobileDashboardUrl } from "./native-session-values";
import {
  dispatchBrowserBridgeMessageToWebView,
  removeChildWebViewLoadingOverlay,
} from "./web-view-surface-scripts";
import {
  setChildWebViewState,
  setNativeShareSavePageLoadingState,
  setPendingSharedSaveUrl,
  setSaveUrlSentPillState,
} from "./welcome-screen-state-updates";
import { captureMobileWebViewError } from "./web-view-error-reports";
import {
  buildChildNavigationStateForContentScript,
  resetChildContentScriptInjectionState,
} from "./child-content-script-injection";
import {
  ensureDashboardInMainWebView,
  openUrlInMainWebView,
} from "./main-web-view-navigation";
import {
  closeChildWebView,
  openUrlInChildWebView,
} from "./child-web-view-page";
import { scheduleSaveUrlSentPillDismiss } from "./save-url-requests";
import { clearPendingSidebarMessages } from "./sidebar-view";
import { handleShouldStartLoadForSurface } from "./web-view-load-requests";

/** Navigation, loads, errors and new windows of the website view. */
export type ChildWebViewNavigationDeps = WelcomeScreenDeps<
  | "getInputs"
  | "getSignal"
  | "getState"
  | "globalLogic"
  | "registerCleanup"
  | "services"
  | "setState",
  | "auth"
  | "child"
  | "main"
  | "nativeBridge"
  | "oauth"
  | "runtime"
  | "save"
  | "share"
  | "sidebar"
>;

export const recoverChildWebViewFromInternalXNavigation = (
  deps: ChildWebViewNavigationDeps,
) => {
  resetChildContentScriptInjectionState(deps);
  const state = deps.base.getState().childWebViewState;
  if (!state || !isXTwitterUrl(state.openedUrl)) {
    return;
  }
  deps.base.setState({
    childDocumentReadyState: null,
    childWebViewState:
      state.internalNavigationRecoveryCount >= 2
        ? {
            ...state,
            isLoading: false,
          }
        : {
            ...state,
            url: state.openedUrl,
            reloadKey: state.reloadKey + 1,
            internalNavigationRecoveryCount:
              state.internalNavigationRecoveryCount + 1,
            navigationState: null,
            error: null,
            isLoading: true,
            isRuntimeReady: false,
            // A new web view mounts: the loader covers it again.
            isPageRevealed: false,
          },
  });
};
export const handleChildNavigationStateChange = (
  deps: ChildWebViewNavigationDeps,
  navigationState: WebViewNavigation,
) => {
  if (
    isInternalWebViewUrl(navigationState.url) &&
    isXTwitterUrl(deps.base.getState().childWebViewState?.openedUrl)
  ) {
    recoverChildWebViewFromInternalXNavigation(deps);
    return;
  }
  deps.child.childMainFrameUrl = navigationState.url;
  deps.child.childMainFrameTitle = navigationState.title || null;
  const message: MobileBrowserNavigationStateMessage = {
    type: MOBILE_BROWSER_NAVIGATION_STATE_MESSAGE_TYPE,
    url: navigationState.url,
    canGoBack: navigationState.canGoBack,
    canGoForward: navigationState.canGoForward,
  };
  const pendingSaveResolution = resolvePendingSaveUrlForNavigation(
    deps.base.getState().childWebViewState,
    navigationState.url,
  );
  if (
    isMobileDashboardUrl({
      url: navigationState.url,
      dashboardUrl: getMobileDashboardUrl(deps.base),
    })
  ) {
    closeChildWebView(deps);
    return;
  }
  deps.main.dashboardReturnState = updateMobileDashboardReturnState({
    state: deps.main.dashboardReturnState,
    navigationUrl: navigationState.url,
  });
  dispatchBrowserBridgeMessageToWebView(
    deps.base,
    "child",
    buildChildNavigationStateForContentScript(deps, message),
  );
  setChildWebViewState(deps.base, (state) => {
    const resolvedState =
      state === deps.base.getState().childWebViewState
        ? pendingSaveResolution.state
        : resolvePendingSaveUrlForNavigation(state, navigationState.url).state;
    return resolvedState
      ? {
          ...resolvedState,
          navigationState: message,
        }
      : resolvedState;
  });
  if (pendingSaveResolution.saveUrl) {
    setPendingSharedSaveUrl(deps.base, pendingSaveResolution.saveUrl);
  }
};
export const handleChildWebViewLoadStart = (
  deps: ChildWebViewNavigationDeps,
  event: WebViewNavigationEvent,
) => {
  if (
    isInternalWebViewUrl(event.nativeEvent.url) &&
    isXTwitterUrl(deps.base.getState().childWebViewState?.openedUrl)
  ) {
    recoverChildWebViewFromInternalXNavigation(deps);
    return;
  }
  resetChildContentScriptInjectionState(deps);
  // A new main-frame document: the sidebar view drops its page scope,
  // and messages the previous document left in the queue go with it.
  deps.child.childMainFrameUrl = event.nativeEvent.url;
  deps.child.childMainFrameTitle = null;
  deps.child.childDocumentKey = createMobileDocumentKey();
  deps.child.childPageHelperReadyDocumentKey = null;
  clearPendingSidebarMessages(deps);
  // Keeps `childDocumentReadyState`: on Android the new document can
  // announce itself before this event, and its runtime injection must
  // still happen. The injection key skips a document that got it.
  const childWebViewState = deps.base.getState().childWebViewState;
  deps.base.setState({
    childWebViewState: childWebViewState
      ? {
          ...childWebViewState,
          error: null,
          isLoading: true,
          isRuntimeReady: false,
        }
      : null,
  });
};
export const handleChildWebViewLoadEnd = (
  deps: ChildWebViewNavigationDeps,
  event: WebViewNavigationEvent | WebViewErrorEvent,
) => {
  const loadedUrl = event.nativeEvent.url;
  if (
    isInternalWebViewUrl(loadedUrl) &&
    isXTwitterUrl(deps.base.getState().childWebViewState?.openedUrl)
  ) {
    recoverChildWebViewFromInternalXNavigation(deps);
    return;
  }
  deps.child.childMainFrameUrl = loadedUrl;
  deps.child.childMainFrameTitle = event.nativeEvent.title || null;
  const message: MobileBrowserNavigationStateMessage = {
    type: MOBILE_BROWSER_NAVIGATION_STATE_MESSAGE_TYPE,
    url: loadedUrl,
    canGoBack: event.nativeEvent.canGoBack,
    canGoForward: event.nativeEvent.canGoForward,
  };
  const pendingSaveResolution = resolvePendingSaveUrlForNavigation(
    deps.base.getState().childWebViewState,
    loadedUrl,
  );
  const shouldWaitForChildRuntime = shouldInjectMobileContentScriptIntoUrl(
    loadedUrl,
    getMobileDashboardUrl(deps.base),
  );
  deps.main.dashboardReturnState = updateMobileDashboardReturnState({
    state: deps.main.dashboardReturnState,
    navigationUrl: loadedUrl,
  });
  if (
    deps.base.getState().nativeShareSavePageLoadingState !== "saving" &&
    deps.base.getState().nativeShareSavePageLoadingState !== "saved"
  ) {
    setNativeShareSavePageLoadingState(deps.base, null);
  }
  setSaveUrlSentPillState(deps.base, (state) => {
    if (
      state &&
      deps.base.getState().childWebViewState?.openedUrl === state.url
    ) {
      scheduleSaveUrlSentPillDismiss(deps, state.id);
    }
    return state;
  });
  removeChildWebViewLoadingOverlay(deps.base);
  dispatchBrowserBridgeMessageToWebView(
    deps.base,
    "child",
    buildChildNavigationStateForContentScript(deps, message),
  );
  const applyLoadedNavigationState = (
    state: ChildWebViewState | null,
  ): ChildWebViewState | null =>
    state
      ? {
          ...state,
          navigationState: message,
          isLoading: false,
          isRuntimeReady: state.isRuntimeReady || !shouldWaitForChildRuntime,
        }
      : state;
  setChildWebViewState(deps.base, (state) => {
    const resolvedState =
      state === deps.base.getState().childWebViewState
        ? pendingSaveResolution.state
        : resolvePendingSaveUrlForNavigation(state, loadedUrl).state;
    return applyLoadedNavigationState(resolvedState);
  });
  if (pendingSaveResolution.saveUrl) {
    setPendingSharedSaveUrl(deps.base, pendingSaveResolution.saveUrl);
  }
};
export const handleChildWebViewError = (
  deps: ChildWebViewNavigationDeps,
  event: WebViewErrorEvent,
) => {
  captureMobileWebViewError(
    deps,
    `child-webview:error:${event.nativeEvent.code}`,
    new Error("Child WebView error"),
  );
  setChildWebViewState(deps.base, (state) =>
    state
      ? {
          ...state,
          error: {
            url: event.nativeEvent.url || state.url,
            description:
              event.nativeEvent.description || "This site did not load.",
          },
          isLoading: false,
        }
      : state,
  );
};
export const handleChildWebViewHttpError = (
  deps: ChildWebViewNavigationDeps,
  event: WebViewHttpErrorEvent,
) => {
  captureMobileWebViewError(
    deps,
    `child-webview:http-error:${event.nativeEvent.statusCode}`,
    new Error("Child WebView HTTP error"),
  );
  setChildWebViewState(deps.base, (state) =>
    state
      ? {
          ...state,
          error: {
            url: event.nativeEvent.url || state.url,
            description: `This site returned HTTP ${event.nativeEvent.statusCode}.`,
          },
          isLoading: false,
        }
      : state,
  );
};
export const handleChildWebViewRenderProcessGone = (
  deps: ChildWebViewNavigationDeps,
  event: WebViewRenderProcessGoneEvent,
) => {
  captureMobileWebViewError(
    deps,
    `child-webview:render-process-gone:${event.nativeEvent.didCrash ? "crash" : "killed"}`,
    new Error("Child WebView render process gone"),
  );
  setChildWebViewState(deps.base, (state) =>
    state
      ? {
          ...state,
          error: {
            url: state.url,
            description: "The embedded browser process stopped.",
          },
          isLoading: false,
        }
      : state,
  );
};
export const handleChildShouldStartLoad = (
  deps: ChildWebViewNavigationDeps,
  request: ShouldStartLoadRequest,
) => {
  // A website may frame or open Memex's own pages, which share the
  // signed-in origin storage. Frames are blocked; a top-level Memex
  // page opens in the main view, without a session fragment.
  if (isSameOriginAsDashboard(request.url, getMobileDashboardUrl(deps.base))) {
    if (isTopFrameNavigation(request)) {
      closeChildWebView(deps);
      if (
        isMobileDashboardUrl({
          url: request.url,
          dashboardUrl: getMobileDashboardUrl(deps.base),
        }) &&
        !resolveMobileViewerDestinationUrl({
          url: request.url,
          dashboardUrl: getMobileDashboardUrl(deps.base),
        })
      ) {
        ensureDashboardInMainWebView(deps);
      } else {
        openUrlInMainWebView(deps, request.url, {
          returnToDashboard: true,
        });
      }
    }
    return false;
  }
  const viewerDestinationUrl = isTopFrameNavigation(request)
    ? resolveMobileViewerDestinationUrl({
        url: request.url,
        dashboardUrl: getMobileDashboardUrl(deps.base),
      })
    : null;
  if (viewerDestinationUrl) {
    closeChildWebView(deps);
    openUrlInMainWebView(deps, viewerDestinationUrl, {
      returnToDashboard: true,
    });
    return false;
  }
  return handleShouldStartLoadForSurface(deps, request, "child");
};
export const handleChildOpenWindow = (
  deps: ChildWebViewNavigationDeps,
  event: WebViewOpenWindowEvent,
) => {
  const targetUrl = event.nativeEvent.targetUrl;
  if (!targetUrl) {
    return;
  }
  if (shouldBlockMobileWebViewExternalAppNavigation(targetUrl)) {
    return;
  }
  if (shouldOpenUrlInMobileWebViewBrowser(targetUrl)) {
    const viewerDestinationUrl = resolveMobileViewerDestinationUrl({
      url: targetUrl,
      dashboardUrl: getMobileDashboardUrl(deps.base),
    });
    if (viewerDestinationUrl) {
      closeChildWebView(deps);
      openUrlInMainWebView(deps, viewerDestinationUrl, {
        returnToDashboard: true,
      });
      return;
    }
    openUrlInChildWebView(deps, targetUrl);
    return;
  }
};
