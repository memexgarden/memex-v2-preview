import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import {
  createMobileDashboardReturnState,
  resolveMobileBackAction,
} from "./mobile-navigation-stack";
import { isSameOriginAsDashboard } from "../utils/screen-helpers";
import type { WelcomeScreenState } from "./welcome-screen-state";
import { logMobileShareStartup } from "./mobile-share-startup-log";
import type { WelcomeScreenDeps } from "./welcome-screen-sessions";
import {
  getEffectiveNativeAuthSession,
  getMobileDashboardUrl,
  getNativeAuthSession,
} from "./native-session-values";
import { setChildWebViewState } from "./welcome-screen-state-updates";
import { resetChildContentScriptInjectionState } from "./child-content-script-injection";
import {
  prepareChildRuntimeForUrl,
  startMobileContentScriptCache,
} from "./child-content-script-source";
import {
  ensureDashboardInMainWebView,
  isMainWebViewOnDashboard,
  openUrlInMainWebView,
} from "./main-web-view-navigation";

/** Opening, mounting and closing the website view. */
export type ChildWebViewPageDeps = WelcomeScreenDeps<
  | "getInputs"
  | "getSignal"
  | "getState"
  | "globalLogic"
  | "registerCleanup"
  | "services"
  | "setState",
  "child" | "main" | "runtime" | "save"
>;

/**
 * Shows the child page when its first load ended, so the page does not
 * wait for the runtime's UI. A runtime that gets ready before the load
 * ends shows it too. A painted page is on screen by then, so a slow site
 * does not show a blank page.
 */
export const revealChildPageAfterFirstLoad = (
  deps: ChildWebViewPageDeps,
): void => {
  const childWebViewState = deps.base.getState().childWebViewState;
  if (
    !childWebViewState ||
    childWebViewState.isPageRevealed ||
    (childWebViewState.isLoading && !childWebViewState.isRuntimeReady)
  ) {
    return;
  }
  setChildWebViewState(deps.base, (state) =>
    state ? { ...state, isPageRevealed: true } : state,
  );
};
/** Mounts the child web view one frame after its loading overlay shows. */
export const mountChildWebViewAfterLoadingFrame = (
  deps: ChildWebViewPageDeps,
): void => {
  cancelChildWebViewMountFrame(deps);
  const childWebViewState = deps.base.getState().childWebViewState;
  if (!childWebViewState) return;
  startMobileContentScriptCache(deps);
  if (deps.base.getState().shouldMountChildWebView) {
    return;
  }

  deps.child.childWebViewMountFrame = requestAnimationFrame(() => {
    deps.child.childWebViewMountFrame = null;
    if (deps.base.getState().childWebViewState !== childWebViewState) {
      return;
    }
    deps.base.setState({ shouldMountChildWebView: true });
  });
};
export const cancelChildWebViewMountFrame = (
  deps: ChildWebViewPageDeps,
): void => {
  if (deps.child.childWebViewMountFrame != null) {
    cancelAnimationFrame(deps.child.childWebViewMountFrame);
    deps.child.childWebViewMountFrame = null;
  }
};
export function getFailedPageUrl(
  deps: ChildWebViewPageDeps,
  state: WelcomeScreenState,
) {
  if (state.mainWebViewError) {
    return state.mainWebViewError.url || state.currentWebViewUrl;
  }
  return state.childWebViewState?.error?.url || state.currentWebViewUrl;
}
export const openUrlInChildWebView = (
  deps: ChildWebViewPageDeps,
  url: string,
  options: {
    savedUrl?: string;
    selectorId?: string;
  } = {},
) => {
  openUrlInChildWebViewWithNativeSession(deps, url, options);
};
export const openUrlInChildWebViewWithNativeSession = (
  deps: ChildWebViewPageDeps,
  url: string,
  options: {
    savedUrl?: string;
    selectorId?: string;
  } = {},
) => {
  // Memex's own pages share the signed-in origin storage: they open in
  // the main view, never in the website view next to other sites.
  if (isSameOriginAsDashboard(url, getMobileDashboardUrl(deps.base))) {
    closeChildWebView(deps);
    openUrlInMainWebView(deps, url, { returnToDashboard: true });
    return;
  }
  deps.main.dashboardReturnState = createMobileDashboardReturnState({
    dashboardUrl: getMobileDashboardUrl(deps.base),
    openedUrl: url,
    returnToDashboard: true,
  });
  deps.child.childMainFrameUrl = null;
  deps.child.childMainFrameTitle = null;
  deps.base.setState({
    childWebViewState: {
      url,
      openedUrl: url,
      savedUrl: options.savedUrl,
      selectorId: options.selectorId,
      openedAt: Date.now(),
      reloadKey: 0,
      internalNavigationRecoveryCount: 0,
      navigationState: null,
      error: null,
      isLoading: true,
      isRuntimeReady: false,
    },
    childDocumentReadyState: null,
    shouldMountChildWebView: false,
  });
  prepareChildRuntimeForUrl(deps, url);
};
export const openPendingChildWebViewWithNativeSession = (
  deps: ChildWebViewPageDeps,
  session?: AuthSessionPayload,
) => {
  if (
    !deps.child.pendingChildWebViewOpen ||
    (!session && !getEffectiveNativeAuthSession(deps.base))
  ) {
    return;
  }

  const pendingOpen = deps.child.pendingChildWebViewOpen;
  deps.child.pendingChildWebViewOpen = null;
  openUrlInChildWebViewWithNativeSession(deps, pendingOpen.url, {
    savedUrl: pendingOpen.savedUrl,
    selectorId: pendingOpen.selectorId,
  });
};
export const closeChildWebView = (deps: ChildWebViewPageDeps) => {
  deps.base.setState({ sharedSavePage: null });
  logMobileShareStartup("closing child webview", {
    hasChildWebViewState: deps.base.getState().childWebViewState != null,
    savePageState: deps.base.getState().nativeShareSavePageLoadingState,
    currentWebViewUrl: deps.base.getState().currentWebViewUrl,
    globalHasAuthSession:
      deps.base.globalLogic.plugins.auth.state.hasAuthSession,
    hasNativeAuthSession: getNativeAuthSession(deps.base) != null,
    hasEffectiveNativeAuthSession:
      getEffectiveNativeAuthSession(deps.base) != null,
  });
  deps.main.dashboardReturnState = null;
  deps.child.pendingChildWebViewOpen = null;
  resetChildContentScriptInjectionState(deps);
  if (deps.save.nativeShareSaveReturnTimeout) {
    clearTimeout(deps.save.nativeShareSaveReturnTimeout);
    deps.save.nativeShareSaveReturnTimeout = null;
  }
  deps.base.setState({
    childWebViewState: null,
    childDocumentReadyState: null,
    shouldMountChildWebView: false,
    nativeShareSavePageLoadingState: null,
    childRuntimeErrorMessage: null,
    saveUrlRequestFailureState: null,
  });
  logMobileShareStartup("child webview closed", {
    hasChildWebViewState: deps.base.getState().childWebViewState != null,
    savePageState: deps.base.getState().nativeShareSavePageLoadingState,
    currentWebViewUrl: deps.base.getState().currentWebViewUrl,
  });
};
export const handleChildBackNavigationRequest = (
  deps: ChildWebViewPageDeps,
): boolean => {
  const childWebViewState = deps.base.getState().childWebViewState;
  if (!childWebViewState) {
    return false;
  }
  if (
    childWebViewState.openedWithoutDashboard ||
    (childWebViewState.savedUrl && !isMainWebViewOnDashboard(deps))
  ) {
    closeChildWebView(deps);
    ensureDashboardInMainWebView(deps);
    return true;
  }
  const action = resolveMobileBackAction({
    returnState: deps.main.dashboardReturnState,
    navigationState: childWebViewState.navigationState,
    dashboardUrl: getMobileDashboardUrl(deps.base),
  });
  if (action === "go-back") {
    deps.base.getInputs().childWebViewRef.current?.goBack();
    return true;
  }
  closeChildWebView(deps);
  ensureDashboardInMainWebView(deps);
  return true;
};
/** The website view's main-frame URL, from native events only. */
export function childPageUrl(deps: ChildWebViewPageDeps): string | null {
  return (
    deps.child.childMainFrameUrl ??
    deps.base.getState().childWebViewState?.url ??
    null
  );
}
export const openFailedPageInBrowser = (deps: ChildWebViewPageDeps) => {
  const targetUrl = getFailedPageUrl(deps, deps.base.getState());
  if (!targetUrl) {
    return;
  }
  void deps.base.services.nativeLinking.openUrl(targetUrl);
};
