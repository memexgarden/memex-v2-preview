import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import {
  createMobileDashboardReturnState,
  resolveMobileBackAction,
} from "./mobile-navigation-stack";
import { isSameOriginAsDashboard } from "../utils/web-view-urls";
import type { WelcomeScreenState } from "./welcome-screen-state";
import { logMobileShareStartup } from "./mobile-share-startup-log";
import { createMobileDocumentKey } from "./welcome-screen-helpers";
import type { WelcomeScreenContext } from "./welcome-screen-sessions";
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

/**
 * Shows the child page when its first load ended, so the page does not
 * wait for the runtime's UI. A runtime that gets ready before the load
 * ends shows it too. A painted page is on screen by then, so a slow site
 * does not show a blank page.
 */
export const revealChildPageAfterFirstLoad = (
  deps: Pick<WelcomeScreenContext, "getState" | "setState">,
): void => {
  const childWebViewState = deps.getState().childWebViewState;
  if (
    !childWebViewState ||
    childWebViewState.isPageRevealed ||
    (childWebViewState.isLoading && !childWebViewState.isRuntimeReady)
  ) {
    return;
  }
  setChildWebViewState(deps, (state) =>
    state ? { ...state, isPageRevealed: true } : state,
  );
};
/** Mounts the child web view one frame after its loading overlay shows. */
export const mountChildWebViewAfterLoadingFrame = (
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
    | "runtime"
  >,
): void => {
  cancelChildWebViewMountFrame(deps);
  const childWebViewState = deps.getState().childWebViewState;
  if (!childWebViewState) return;
  startMobileContentScriptCache(deps);
  if (deps.getState().shouldMountChildWebView) {
    return;
  }

  deps.child.childWebViewMountFrame = requestAnimationFrame(() => {
    deps.child.childWebViewMountFrame = null;
    if (deps.getState().childWebViewState !== childWebViewState) {
      return;
    }
    deps.setState({ shouldMountChildWebView: true });
  });
};
export const cancelChildWebViewMountFrame = (
  deps: Pick<WelcomeScreenContext, "child">,
): void => {
  if (deps.child.childWebViewMountFrame != null) {
    cancelAnimationFrame(deps.child.childWebViewMountFrame);
    deps.child.childWebViewMountFrame = null;
  }
};
export function getFailedPageUrl(state: WelcomeScreenState) {
  if (state.mainWebViewError) {
    return state.mainWebViewError.url || state.currentWebViewUrl;
  }
  return state.childWebViewState?.error?.url || state.currentWebViewUrl;
}
export const openUrlInChildWebView = (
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
  url: string,
  options: {
    savedUrl?: string;
    selectorId?: string;
  } = {},
) => {
  openUrlInChildWebViewWithNativeSession(deps, url, options);
};
const openUrlInChildWebViewWithNativeSession = (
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
  url: string,
  options: {
    savedUrl?: string;
    selectorId?: string;
  } = {},
) => {
  // Memex's own pages share the signed-in origin storage: they open in
  // the main view, never in the website view next to other sites.
  if (isSameOriginAsDashboard(url, getMobileDashboardUrl(deps))) {
    closeChildWebView(deps);
    openUrlInMainWebView(deps, url, { returnToDashboard: true });
    return;
  }
  deps.main.dashboardReturnState = createMobileDashboardReturnState({
    dashboardUrl: getMobileDashboardUrl(deps),
    openedUrl: url,
    returnToDashboard: true,
  });
  deps.child.childMainFrameUrl = null;
  deps.child.childMainFrameTitle = null;
  deps.child.childDocumentKey = createMobileDocumentKey();
  deps.child.childPageHelperReadyDocumentKey = null;
  deps.setState({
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
  session?: AuthSessionPayload,
) => {
  if (
    !deps.child.pendingChildWebViewOpen ||
    (!session && !getEffectiveNativeAuthSession(deps))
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
export const closeChildWebView = (
  deps: Pick<
    WelcomeScreenContext,
    | "services"
    | "globalLogic"
    | "getState"
    | "setState"
    | "child"
    | "main"
    | "runtime"
    | "save"
  >,
) => {
  deps.setState({ sharedSavePage: null });
  logMobileShareStartup("closing child webview", {
    hasChildWebViewState: deps.getState().childWebViewState != null,
    savePageState: deps.getState().nativeShareSavePageLoadingState,
    currentWebViewUrl: deps.getState().currentWebViewUrl,
    globalHasAuthSession: deps.globalLogic.plugins.auth.state.hasAuthSession,
    hasNativeAuthSession: getNativeAuthSession(deps) != null,
    hasEffectiveNativeAuthSession: getEffectiveNativeAuthSession(deps) != null,
  });
  deps.main.dashboardReturnState = null;
  deps.child.pendingChildWebViewOpen = null;
  deps.child.childDocumentKey = createMobileDocumentKey();
  deps.child.childPageHelperReadyDocumentKey = null;
  resetChildContentScriptInjectionState(deps);
  if (deps.save.nativeShareSaveReturnTimeout) {
    clearTimeout(deps.save.nativeShareSaveReturnTimeout);
    deps.save.nativeShareSaveReturnTimeout = null;
  }
  deps.setState({
    childWebViewState: null,
    childDocumentReadyState: null,
    shouldMountChildWebView: false,
    nativeShareSavePageLoadingState: null,
    childRuntimeErrorMessage: null,
    saveUrlRequestFailureState: null,
  });
  logMobileShareStartup("child webview closed", {
    hasChildWebViewState: deps.getState().childWebViewState != null,
    savePageState: deps.getState().nativeShareSavePageLoadingState,
    currentWebViewUrl: deps.getState().currentWebViewUrl,
  });
};
export const handleChildBackNavigationRequest = (
  deps: Pick<
    WelcomeScreenContext,
    | "services"
    | "globalLogic"
    | "getInputs"
    | "getState"
    | "setState"
    | "child"
    | "main"
    | "runtime"
    | "save"
  >,
): boolean => {
  const childWebViewState = deps.getState().childWebViewState;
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
    dashboardUrl: getMobileDashboardUrl(deps),
  });
  if (action === "go-back") {
    deps.getInputs().childWebViewRef.current?.goBack();
    return true;
  }
  closeChildWebView(deps);
  ensureDashboardInMainWebView(deps);
  return true;
};
/** The website view's main-frame URL, from native events only. */
export function childPageUrl(
  deps: Pick<WelcomeScreenContext, "getState" | "child">,
): string | null {
  return (
    deps.child.childMainFrameUrl ??
    deps.getState().childWebViewState?.url ??
    null
  );
}
export const openFailedPageInBrowser = (
  deps: Pick<WelcomeScreenContext, "services" | "getState">,
) => {
  const targetUrl = getFailedPageUrl(deps.getState());
  if (!targetUrl) {
    return;
  }
  void deps.services.nativeLinking.openUrl(targetUrl);
};
