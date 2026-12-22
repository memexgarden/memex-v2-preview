import type { SavedPageContext } from "../logic/saved-page-background-logic";
import { MOBILE_SAVE_URL_RESULT_MESSAGE_TYPE } from "@app/common/features/mobile-browser/mobile-browser-bridge";
import {
  applySaveUrlResultToChildWebViewState,
  createInitialSharedUrlChildWebViewState,
  createSavedChildWebViewState,
  shouldSkipMobileSharePageTools,
} from "./mobile-save-url-state";
import { buildMobileSavedUrlInjectionScript } from "../utils/content-script-injection-scripts";
import {
  createMobileSaveUrlRequestId,
  MOBILE_SAVE_URL_SENT_PILL_MS,
  SaveUrlRequestState,
} from "../utils/save-url-request-values";
import type { WelcomeScreenState } from "./welcome-screen-state";
import { logMobileShareStartup } from "./mobile-share-startup-log";
import { shouldRefreshNativeAuthSessionBeforeSave } from "./welcome-screen-helpers";
import type { WelcomeScreenDeps } from "./welcome-screen-sessions";
import {
  getEffectiveNativeAuthSession,
  getNativeApiUrl,
  getNativeAuthSession,
  getNativeFunctionsUrl,
  getNativePublishableKey,
} from "./native-session-values";
import { dispatchBrowserBridgeMessageToWebView } from "./web-view-surface-scripts";
import {
  setChildRuntimeErrorMessage,
  setChildWebViewState,
  setNativeShareSavePageLoadingState,
  setPendingSharedSaveUrl,
  setSaveUrlRequestFailureState,
} from "./welcome-screen-state-updates";
import { resetChildContentScriptInjectionState } from "./child-content-script-injection";
import { startMobileContentScriptCache } from "./child-content-script-source";
import {
  handleSaveUrlRequestFailure,
  refreshNativeSaveSession,
  registerSaveUrlRequest,
  returnToDashboardFromSaveOverlay,
} from "./save-url-requests";
import { openAuthWebView } from "./auth-prompt";

/** The save of a page that the share extension sent, and the saved page tools. */
export type NativeShareSaveDeps = WelcomeScreenDeps<
  | "getInputs"
  | "getSignal"
  | "getState"
  | "globalLogic"
  | "registerCleanup"
  | "services"
  | "setState",
  "auth" | "child" | "main" | "runtime" | "save" | "share"
>;

export const startPendingSharedSaveRequest = (deps: NativeShareSaveDeps) => {
  const sharedSaveUrl = deps.base.getState().pendingSharedSaveUrl;
  if (!sharedSaveUrl) {
    return;
  }
  if (deps.base.globalLogic.plugins.auth.state.hasAuthSession == null) {
    return;
  }
  if (!getEffectiveNativeAuthSession(deps.base)) {
    setNativeShareSavePageLoadingState(deps.base, null);
    openAuthWebView(deps, "native-share-save-missing-shell-session", "child");
    return;
  }
  setPendingSharedSaveUrl(deps.base, null);
  void startNativeShareSaveRequest(deps, sharedSaveUrl);
};
export const scheduleNativeShareSaveReturn = (deps: NativeShareSaveDeps) => {
  if (deps.base.getState().sharedSavePage) return;
  if (deps.save.nativeShareSaveReturnTimeout) {
    clearTimeout(deps.save.nativeShareSaveReturnTimeout);
  }
  logMobileShareStartup("scheduling saved overlay hide", {
    delayMs: MOBILE_SAVE_URL_SENT_PILL_MS,
    savePageState: deps.base.getState().nativeShareSavePageLoadingState,
    globalHasAuthSession:
      deps.base.globalLogic.plugins.auth.state.hasAuthSession,
    hasNativeAuthSession: getNativeAuthSession(deps.base) != null,
    hasEffectiveNativeAuthSession:
      getEffectiveNativeAuthSession(deps.base) != null,
  });
  deps.save.nativeShareSaveReturnTimeout = setTimeout(() => {
    logMobileShareStartup("saved overlay hide fired", {
      savePageState: deps.base.getState().nativeShareSavePageLoadingState,
      hasChildWebViewState: deps.base.getState().childWebViewState != null,
      savedUrlSource: deps.base.getState().childWebViewState?.savedUrlSource,
      globalHasAuthSession:
        deps.base.globalLogic.plugins.auth.state.hasAuthSession,
      hasNativeAuthSession: getNativeAuthSession(deps.base) != null,
      hasEffectiveNativeAuthSession:
        getEffectiveNativeAuthSession(deps.base) != null,
    });
    deps.save.nativeShareSaveReturnTimeout = null;
    setNativeShareSavePageLoadingState(deps.base, null);
  }, MOBILE_SAVE_URL_SENT_PILL_MS);
};
export const finishSavedOnlyNativeShareSave = (deps: NativeShareSaveDeps) => {
  deps.save.nativeShareSaveCompletedForCurrentChild = true;
  resetChildContentScriptInjectionState(deps);
  if (deps.save.nativeShareSaveReturnTimeout) {
    clearTimeout(deps.save.nativeShareSaveReturnTimeout);
    deps.save.nativeShareSaveReturnTimeout = null;
  }
  setChildRuntimeErrorMessage(deps.base, null);
  setNativeShareSavePageLoadingState(deps.base, "saved");
  setChildWebViewState(deps.base, null);
};
export const finishNativeShareSaveRequest = (
  deps: NativeShareSaveDeps,
  params: {
    requestId: string;
    errorMessage?: string;
    errorCode?: string;
    lifecycle?: { request: SaveUrlRequestState; signal: AbortSignal };
  },
) => {
  const saveRequest = deps.save.saveUrlRequests[params.requestId];
  if (
    !saveRequest ||
    (params.lifecycle && params.lifecycle.request !== saveRequest)
  ) {
    return;
  }
  delete deps.save.saveUrlRequests[params.requestId];
  const timeoutId = deps.save.saveUrlRequestTimeouts[params.requestId];
  if (timeoutId) {
    clearTimeout(timeoutId);
    delete deps.save.saveUrlRequestTimeouts[params.requestId];
  }
  if (params.lifecycle?.signal.aborted) return;
  const savedUrl = saveRequest.url;
  if (
    saveRequest.source === "native-share" &&
    deps.base.getState().sharedSavePage?.requestId !== params.requestId
  ) {
    return;
  }
  const saveSucceeded = !params.errorMessage;
  const childWebViewState = deps.base.getState().childWebViewState;
  const shouldDriveSavePageLoadingState =
    saveRequest.source === "native-share" ||
    deps.base.getState().nativeShareSavePageLoadingState === "saving";
  logMobileShareStartup("native share save finished", {
    saveSucceeded,
    source: saveRequest.source,
    shouldDriveSavePageLoadingState,
    hasChildWebViewState: childWebViewState != null,
    childIsLoading: childWebViewState?.isLoading,
    childIsRuntimeReady: childWebViewState?.isRuntimeReady,
    savePageState: deps.base.getState().nativeShareSavePageLoadingState,
    globalHasAuthSession:
      deps.base.globalLogic.plugins.auth.state.hasAuthSession,
    hasNativeAuthSession: getNativeAuthSession(deps.base) != null,
    hasEffectiveNativeAuthSession:
      getEffectiveNativeAuthSession(deps.base) != null,
    errorCode: params.errorCode,
    errorMessage: params.errorMessage,
  });
  dispatchBrowserBridgeMessageToWebView(deps.base, "sidebar", {
    type: MOBILE_SAVE_URL_RESULT_MESSAGE_TYPE,
    requestId: params.requestId,
    url: savedUrl,
    ok: saveSucceeded,
    error: params.errorMessage,
  });
  if (!saveSucceeded) {
    const finishFailure = () => {
      if (shouldDriveSavePageLoadingState) {
        setNativeShareSavePageLoadingState(deps.base, null);
      }
      setChildWebViewState(deps.base, (state) =>
        applySaveUrlResultToChildWebViewState(state, {
          url: savedUrl,
          ok: false,
          source: saveRequest.source,
        }),
      );
      handleSaveUrlRequestFailure(deps, {
        requestId: params.requestId,
        url: savedUrl,
        errorMessage: params.errorMessage ?? "Saving this shared URL failed.",
        errorCode: params.errorCode,
      });
    };
    finishFailure();
    return;
  }
  const finishSuccess = () => {
    if (
      saveRequest.source === "native-share" &&
      shouldSkipMobileSharePageTools(savedUrl)
    ) {
      finishSavedOnlyNativeShareSave(deps);
      return;
    }
    if (saveRequest.source === "native-share") {
      deps.save.nativeShareSaveCompletedForCurrentChild = true;
    }
    if (shouldDriveSavePageLoadingState) {
      setNativeShareSavePageLoadingState(deps.base, "saved");
      if (deps.base.getState().childWebViewState?.isRuntimeReady === true) {
        scheduleNativeShareSaveReturn(deps);
      }
    }
    setChildWebViewState(deps.base, (state) =>
      state
        ? applySaveUrlResultToChildWebViewState(state, {
            url: savedUrl,
            ok: true,
            source: saveRequest.source,
          })
        : createSavedChildWebViewState(savedUrl),
    );
    deps.base
      .getInputs()
      .childWebViewRef.current?.injectJavaScript(
        buildMobileSavedUrlInjectionScript(savedUrl),
      );
  };
  finishSuccess();
};
export const startNativeShareSaveRequest = async (
  deps: NativeShareSaveDeps,
  url: string,
) => {
  if (!getEffectiveNativeAuthSession(deps.base)) return;
  const activeSave = deps.base.getState().sharedSavePage;
  if (
    activeSave?.url === url &&
    (activeSave.queued ||
      (activeSave.requestId && deps.save.saveUrlRequests[activeSave.requestId]))
  )
    return;
  const requestId = createMobileSaveUrlRequestId();
  const screenId = deps.base.getState().sharedSavePage?.id;
  const sharedSavePage = deps.base.getState().sharedSavePage;
  if (sharedSavePage?.url === url) {
    deps.base.setState({
      sharedSavePage: { ...sharedSavePage, requestId },
    });
  }
  setNativeShareSavePageLoadingState(deps.base, "saving");
  setSaveUrlRequestFailureState(deps.base, null);
  setChildRuntimeErrorMessage(deps.base, null);
  registerSaveUrlRequest(deps, {
    requestId,
    url,
    source: "native-share",
    phase: "queued",
  });
  deps.save.nativeShareSaveStartedAt = Date.now();
  if (!shouldSkipMobileSharePageTools(url)) {
    startMobileContentScriptCache(deps);
    setChildWebViewState(
      deps.base,
      (state) => state ?? createInitialSharedUrlChildWebViewState(url),
    );
  }
  const signal = deps.base.getSignal();
  try {
    await deps.base
      .getInputs()
      .background.linkSaveQueue.enqueue({ id: requestId, url });
    if (signal.aborted || deps.base.getState().sharedSavePage?.id !== screenId)
      return;
    const queuedSavePage = deps.base.getState().sharedSavePage;
    deps.base.setState({
      sharedSavePage: queuedSavePage
        ? { ...queuedSavePage, queued: true }
        : null,
      nativeShareSavePageLoadingState: "saved",
    });
  } catch (error) {
    delete deps.save.saveUrlRequests[requestId];
    if (signal.aborted || deps.base.getState().sharedSavePage?.id !== screenId)
      return;
    handleSaveUrlRequestFailure(deps, {
      requestId,
      url,
      errorMessage: error instanceof Error ? error.message : String(error),
    });
  }
};
export const getSavedPageContext = async (
  deps: NativeShareSaveDeps,
): Promise<SavedPageContext> => {
  let authSession = getEffectiveNativeAuthSession(deps.base);
  const userId = deps.base.globalLogic.plugins.auth.state.currentUserId;
  if (!authSession || !userId)
    throw new Error("Sign in to edit your saved link.");
  if (shouldRefreshNativeAuthSessionBeforeSave(authSession)) {
    authSession = await refreshNativeSaveSession(deps, authSession);
  }
  return {
    authSession,
    userId,
    apiUrl: getNativeApiUrl(deps.base),
    functionsUrl: getNativeFunctionsUrl(deps.base),
    publishableKey: getNativePublishableKey(deps.base),
  };
};
export const openSavedPageReader = (deps: NativeShareSaveDeps) => {
  const sharedSavePage = deps.base.getState().sharedSavePage;
  if (
    !sharedSavePage ||
    !sharedSavePage.processingRequestId ||
    deps.base.getState().childWebViewState?.isRuntimeReady !== true ||
    deps.base.getState().nativeShareSavePageLoadingState !== "saved" ||
    deps.base.getState().childRuntimeErrorMessage
  )
    return;
  deps.base.setState({
    sharedSavePage: null,
    nativeShareSavePageLoadingState: null,
  });
};
export function canAnnotateSharedPage(
  deps: NativeShareSaveDeps,
  state: Readonly<WelcomeScreenState>,
) {
  return (
    state.sharedSavePage != null &&
    !shouldSkipMobileSharePageTools(state.sharedSavePage.url)
  );
}
export const handleSavePageReturnToSourceApp = (deps: NativeShareSaveDeps) => {
  logMobileShareStartup("returning from native share save", {
    platform: deps.base.services.nativeRuntime.platform,
    savePageState: deps.base.getState().nativeShareSavePageLoadingState,
    hasChildWebViewState: deps.base.getState().childWebViewState != null,
    currentWebViewUrl: deps.base.getState().currentWebViewUrl,
    globalHasAuthSession:
      deps.base.globalLogic.plugins.auth.state.hasAuthSession,
    hasNativeAuthSession: getNativeAuthSession(deps.base) != null,
    hasEffectiveNativeAuthSession:
      getEffectiveNativeAuthSession(deps.base) != null,
  });
  if (deps.save.nativeShareSaveReturnTimeout) {
    clearTimeout(deps.save.nativeShareSaveReturnTimeout);
    deps.save.nativeShareSaveReturnTimeout = null;
  }
  returnToDashboardFromSaveOverlay(deps);
};
