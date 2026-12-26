import type { WelcomeScreenContext } from "./welcome-screen-sessions";
import type { WelcomeScreenReactionSnapshot } from "./welcome-screen-state";
import {
  ensureInitialShareDashboardReturnState,
  handleCurrentWebViewUrlChange,
} from "./native-share-intent";
import {
  handleInitialNativeAuthRouting,
  handleMissingChildAuthSession,
  handleNativeAuthSessionBackendMismatch,
  handlePendingAuthRequired,
} from "./auth-prompt";
import {
  handleInitialOAuthCallbackParam,
  syncInitialOAuthCallbackUrl,
} from "./native-oauth-callbacks";
import { injectChildContentScriptWhenReady } from "./child-content-script-injection";
import { injectForwardedSharePayload } from "./forwarded-share-payload";
import {
  mountChildWebViewAfterLoadingFrame,
  revealChildPageAfterFirstLoad,
} from "./child-web-view-page";
import {
  refreshChildContentScriptSourceIfMissing,
  releaseMobileContentScriptSource,
} from "./child-content-script-source";
import {
  releaseSidebarViewWithoutChild,
  syncSidebarPageContext,
} from "./sidebar-view";
import { startPendingSharedSaveRequest } from "./native-share-save";
import { syncSaveQueueSession } from "./save-url-requests";
import { syncShellThemeToWebViews } from "./web-view-surface-scripts";

export const readReactionSnapshot = (
  deps: Pick<WelcomeScreenContext, "globalLogic" | "getInputs" | "getState">,
): WelcomeScreenReactionSnapshot => {
  const authState = deps.globalLogic.plugins.auth.state;
  return {
    state: deps.getState(),
    currentAuthSession: authState.currentAuthSession,
    hasAuthSession: authState.hasAuthSession,
    inputs: deps.getInputs(),
  };
};

/**
 * Runs once after a burst of changes to this Logic's state, the auth
 * session or the inputs, so the reactions see the settled values.
 */
export const scheduleStateReactions = (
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
    | "sidebar"
    | "share"
    | "reactions"
    | "auth"
    | "oauth"
  >,
) => {
  if (
    deps.reactions.reactionSnapshot == null ||
    deps.reactions.isStateReactionScheduled
  ) {
    return;
  }
  deps.reactions.isStateReactionScheduled = true;
  queueMicrotask(() => {
    deps.reactions.isStateReactionScheduled = false;
    if (deps.getSignal().aborted) {
      return;
    }
    const previous = deps.reactions.reactionSnapshot;
    const next = readReactionSnapshot(deps);
    deps.reactions.reactionSnapshot = next;
    runStateReactions(deps, previous, next);
  });
};

/**
 * Each reaction runs when one of the values it depends on changed since the
 * last run, and all of them on the first run. The order carries behaviour.
 */
export const runStateReactions = (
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
    | "sidebar"
    | "share"
    | "reactions"
    | "auth"
    | "oauth"
  >,
  previous: WelcomeScreenReactionSnapshot | null,
  next: WelcomeScreenReactionSnapshot,
): void => {
  const changed = (
    read: (snapshot: WelcomeScreenReactionSnapshot) => unknown[],
  ): boolean => {
    if (!previous) {
      return true;
    }
    const before = read(previous);
    return read(next).some((value, index) => !Object.is(value, before[index]));
  };

  if (changed((s) => [s.state.currentWebViewUrl])) {
    handleCurrentWebViewUrlChange(deps);
  }
  if (
    changed((s) => [
      s.currentAuthSession,
      s.hasAuthSession,
      s.state.pendingSharedSaveUrl,
    ])
  ) {
    startPendingSharedSaveRequest(deps);
    syncSaveQueueSession(deps, {
      // A null auth state is the app start, which only loads the session.
      isSignIn:
        previous?.hasAuthSession != null &&
        previous.currentAuthSession == null &&
        next.currentAuthSession != null,
    });
  }
  if (
    changed((s) => [
      s.inputs.currentAppUrl,
      s.inputs.searchParams.oauthCallbackUrl,
    ])
  ) {
    syncInitialOAuthCallbackUrl(deps);
  }
  if (
    changed((s) => [
      s.inputs.hasShareIntent,
      s.inputs.searchParams.dataUrl,
      s.inputs.shareIntent,
      s.inputs.windowDimensions.height,
      s.inputs.windowDimensions.width,
    ])
  ) {
    ensureInitialShareDashboardReturnState(deps);
  }
  if (
    changed((s) => [
      s.state.forwardedShareItems,
      s.state.forwardedShareNonce,
      s.state.isWebViewLoaded,
      s.currentAuthSession,
      s.inputs.currentAppUrl,
    ])
  ) {
    injectForwardedSharePayload(deps);
  }
  if (
    changed((s) => [
      s.inputs.currentAppUrl,
      s.inputs.searchParams.oauthCallbackUrl,
      s.state.currentWebViewUrl,
      s.state.isWebViewLoaded,
    ])
  ) {
    handleInitialOAuthCallbackParam(deps);
  }
  if (
    changed((s) => [
      s.currentAuthSession,
      s.state.childDocumentReadyState?.documentId,
      s.state.childDocumentReadyState?.url,
      s.state.childWebViewState?.openedUrl,
      s.state.childWebViewState?.isLoading,
      s.state.childWebViewState?.isRuntimeReady,
      s.state.childWebViewState?.navigationState?.url,
      s.state.childWebViewState?.url,
      s.state.mobileContentScriptManifestRuntimeVersion,
      s.state.mobileContentScriptSource,
    ])
  ) {
    injectChildContentScriptWhenReady(deps);
  }
  if (
    changed((s) => [
      s.state.childWebViewState?.isLoading,
      s.state.childWebViewState?.isRuntimeReady,
    ])
  ) {
    revealChildPageAfterFirstLoad(deps);
  }
  if (
    changed((s) => [s.state.childWebViewState, s.state.shouldMountChildWebView])
  ) {
    mountChildWebViewAfterLoadingFrame(deps);
  }
  if (changed((s) => [s.state.childWebViewState == null])) {
    releaseMobileContentScriptSource(deps);
    releaseSidebarViewWithoutChild(deps);
  }
  if (changed((s) => [s.state.childWebViewState])) {
    syncSidebarPageContext(deps);
  }
  if (
    changed((s) => [
      s.state.childWebViewState?.openedUrl,
      s.state.childWebViewState?.navigationState?.url,
      s.state.childWebViewState?.url,
      s.state.mobileContentScriptSource,
      s.state.nativeShareSavePageLoadingState,
    ])
  ) {
    refreshChildContentScriptSourceIfMissing(deps);
  }
  if (changed((s) => [s.currentAuthSession, s.hasAuthSession])) {
    handlePendingAuthRequired(deps);
  }
  if (
    changed((s) => [
      s.currentAuthSession,
      s.hasAuthSession,
      s.state.authWebViewState,
      s.state.currentWebViewUrl,
    ])
  ) {
    handleInitialNativeAuthRouting(deps);
  }
  if (changed((s) => [s.currentAuthSession])) {
    handleNativeAuthSessionBackendMismatch(deps);
  }
  if (
    changed((s) => [
      s.currentAuthSession,
      s.hasAuthSession,
      s.state.childWebViewState,
    ])
  ) {
    handleMissingChildAuthSession(deps);
  }
  if (
    changed((s) => [
      s.inputs.globalState.colorTheme,
      s.inputs.globalState.colorThemePreference,
    ])
  ) {
    syncShellThemeToWebViews(deps);
  }
  if (
    !deps.reactions.didNotifyInitialPresentationReady &&
    (!next.state.isMainWebViewLoading ||
      next.state.sharedSavePage != null ||
      next.state.mainWebViewError != null ||
      next.state.authWebViewState != null ||
      next.state.childWebViewState != null)
  ) {
    deps.reactions.didNotifyInitialPresentationReady = true;
    next.inputs.onInitialPresentationReady?.();
  }
};
