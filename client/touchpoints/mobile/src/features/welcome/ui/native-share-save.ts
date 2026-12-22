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
import type { WelcomeScreenContext } from "./welcome-screen-sessions";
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

export const startPendingSharedSaveRequest = (
  deps: Pick<
    WelcomeScreenContext,
    | "services"
    | "globalLogic"
    | "getInputs"
    | "getState"
    | "setState"
    | "getSignal"
    | "registerCleanup"
    | "runtime"
    | "save"
    | "auth"
  >,
) => {
  const sharedSaveUrl = deps.getState().pendingSharedSaveUrl;
  if (!sharedSaveUrl) {
    return;
  }
  if (deps.globalLogic.plugins.auth.state.hasAuthSession == null) {
    return;
  }
  if (!getEffectiveNativeAuthSession(deps)) {
    setNativeShareSavePageLoadingState(deps, null);
    openAuthWebView(deps, "native-share-save-missing-shell-session", "child");
    return;
  }
  setPendingSharedSaveUrl(deps, null);
  void startNativeShareSaveRequest(deps, sharedSaveUrl);
};
export const scheduleNativeShareSaveReturn = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "globalLogic" | "getState" | "setState" | "save"
  >,
) => {
  if (deps.getState().sharedSavePage) return;
  if (deps.save.nativeShareSaveReturnTimeout) {
    clearTimeout(deps.save.nativeShareSaveReturnTimeout);
  }
  logMobileShareStartup("scheduling saved overlay hide", {
    delayMs: MOBILE_SAVE_URL_SENT_PILL_MS,
    savePageState: deps.getState().nativeShareSavePageLoadingState,
    globalHasAuthSession: deps.globalLogic.plugins.auth.state.hasAuthSession,
    hasNativeAuthSession: getNativeAuthSession(deps) != null,
    hasEffectiveNativeAuthSession: getEffectiveNativeAuthSession(deps) != null,
  });
  deps.save.nativeShareSaveReturnTimeout = setTimeout(() => {
    logMobileShareStartup("saved overlay hide fired", {
      savePageState: deps.getState().nativeShareSavePageLoadingState,
      hasChildWebViewState: deps.getState().childWebViewState != null,
      savedUrlSource: deps.getState().childWebViewState?.savedUrlSource,
      globalHasAuthSession: deps.globalLogic.plugins.auth.state.hasAuthSession,
      hasNativeAuthSession: getNativeAuthSession(deps) != null,
      hasEffectiveNativeAuthSession:
        getEffectiveNativeAuthSession(deps) != null,
    });
    deps.save.nativeShareSaveReturnTimeout = null;
    setNativeShareSavePageLoadingState(deps, null);
  }, MOBILE_SAVE_URL_SENT_PILL_MS);
};
const finishSavedOnlyNativeShareSave = (
  deps: Pick<
    WelcomeScreenContext,
    "getState" | "setState" | "child" | "runtime" | "save"
  >,
) => {
  deps.save.nativeShareSaveCompletedForCurrentChild = true;
  resetChildContentScriptInjectionState(deps);
  if (deps.save.nativeShareSaveReturnTimeout) {
    clearTimeout(deps.save.nativeShareSaveReturnTimeout);
    deps.save.nativeShareSaveReturnTimeout = null;
  }
  setChildRuntimeErrorMessage(deps, null);
  setNativeShareSavePageLoadingState(deps, "saved");
  setChildWebViewState(deps, null);
};
export const finishNativeShareSaveRequest = (
  deps: Pick<
    WelcomeScreenContext,
    | "services"
    | "globalLogic"
    | "getInputs"
    | "getState"
    | "setState"
    | "child"
    | "runtime"
    | "save"
  >,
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
    deps.getState().sharedSavePage?.requestId !== params.requestId
  ) {
    return;
  }
  const saveSucceeded = !params.errorMessage;
  const childWebViewState = deps.getState().childWebViewState;
  const shouldDriveSavePageLoadingState =
    saveRequest.source === "native-share" ||
    deps.getState().nativeShareSavePageLoadingState === "saving";
  logMobileShareStartup("native share save finished", {
    saveSucceeded,
    source: saveRequest.source,
    shouldDriveSavePageLoadingState,
    hasChildWebViewState: childWebViewState != null,
    childIsLoading: childWebViewState?.isLoading,
    childIsRuntimeReady: childWebViewState?.isRuntimeReady,
    savePageState: deps.getState().nativeShareSavePageLoadingState,
    globalHasAuthSession: deps.globalLogic.plugins.auth.state.hasAuthSession,
    hasNativeAuthSession: getNativeAuthSession(deps) != null,
    hasEffectiveNativeAuthSession: getEffectiveNativeAuthSession(deps) != null,
    errorCode: params.errorCode,
    errorMessage: params.errorMessage,
  });
  dispatchBrowserBridgeMessageToWebView(deps, "sidebar", {
    type: MOBILE_SAVE_URL_RESULT_MESSAGE_TYPE,
    requestId: params.requestId,
    url: savedUrl,
    ok: saveSucceeded,
    error: params.errorMessage,
  });
  if (!saveSucceeded) {
    const finishFailure = () => {
      if (shouldDriveSavePageLoadingState) {
        setNativeShareSavePageLoadingState(deps, null);
      }
      setChildWebViewState(deps, (state) =>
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
      setNativeShareSavePageLoadingState(deps, "saved");
      if (deps.getState().childWebViewState?.isRuntimeReady === true) {
        scheduleNativeShareSaveReturn(deps);
      }
    }
    setChildWebViewState(deps, (state) =>
      state
        ? applySaveUrlResultToChildWebViewState(state, {
            url: savedUrl,
            ok: true,
            source: saveRequest.source,
          })
        : createSavedChildWebViewState(savedUrl),
    );
    deps
      .getInputs()
      .childWebViewRef.current?.injectJavaScript(
        buildMobileSavedUrlInjectionScript(savedUrl),
      );
  };
  finishSuccess();
};
export const startNativeShareSaveRequest = async (
  deps: Pick<
    WelcomeScreenContext,
    | "services"
    | "globalLogic"
    | "getInputs"
    | "getState"
    | "setState"
    | "getSignal"
    | "registerCleanup"
    | "runtime"
    | "save"
  >,
  url: string,
) => {
  if (!getEffectiveNativeAuthSession(deps)) return;
  const activeSave = deps.getState().sharedSavePage;
  if (
    activeSave?.url === url &&
    (activeSave.queued ||
      (activeSave.requestId && deps.save.saveUrlRequests[activeSave.requestId]))
  )
    return;
  const requestId = createMobileSaveUrlRequestId();
  const screenId = deps.getState().sharedSavePage?.id;
  const sharedSavePage = deps.getState().sharedSavePage;
  if (sharedSavePage?.url === url) {
    deps.setState({
      sharedSavePage: { ...sharedSavePage, requestId },
    });
  }
  setNativeShareSavePageLoadingState(deps, "saving");
  setSaveUrlRequestFailureState(deps, null);
  setChildRuntimeErrorMessage(deps, null);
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
      deps,
      (state) => state ?? createInitialSharedUrlChildWebViewState(url),
    );
  }
  const signal = deps.getSignal();
  try {
    await deps
      .getInputs()
      .background.linkSaveQueue.enqueue({ id: requestId, url });
    if (signal.aborted || deps.getState().sharedSavePage?.id !== screenId)
      return;
    const queuedSavePage = deps.getState().sharedSavePage;
    deps.setState({
      sharedSavePage: queuedSavePage
        ? { ...queuedSavePage, queued: true }
        : null,
      nativeShareSavePageLoadingState: "saved",
    });
  } catch (error) {
    delete deps.save.saveUrlRequests[requestId];
    if (signal.aborted || deps.getState().sharedSavePage?.id !== screenId)
      return;
    handleSaveUrlRequestFailure(deps, {
      requestId,
      url,
      errorMessage: error instanceof Error ? error.message : String(error),
    });
  }
};
export const getSavedPageContext = async (
  deps: Pick<WelcomeScreenContext, "services" | "globalLogic">,
): Promise<SavedPageContext> => {
  let authSession = getEffectiveNativeAuthSession(deps);
  const userId = deps.globalLogic.plugins.auth.state.currentUserId;
  if (!authSession || !userId)
    throw new Error("Sign in to edit your saved link.");
  if (shouldRefreshNativeAuthSessionBeforeSave(authSession)) {
    authSession = await refreshNativeSaveSession(deps, authSession);
  }
  return {
    authSession,
    userId,
    apiUrl: getNativeApiUrl(deps),
    functionsUrl: getNativeFunctionsUrl(deps),
    publishableKey: getNativePublishableKey(deps),
  };
};
export const openSavedPageReader = (
  deps: Pick<WelcomeScreenContext, "getState" | "setState">,
) => {
  const sharedSavePage = deps.getState().sharedSavePage;
  if (
    !sharedSavePage ||
    !sharedSavePage.processingRequestId ||
    deps.getState().childWebViewState?.isRuntimeReady !== true ||
    deps.getState().nativeShareSavePageLoadingState !== "saved" ||
    deps.getState().childRuntimeErrorMessage
  )
    return;
  deps.setState({
    sharedSavePage: null,
    nativeShareSavePageLoadingState: null,
  });
};
export function canAnnotateSharedPage(state: Readonly<WelcomeScreenState>) {
  return (
    state.sharedSavePage != null &&
    !shouldSkipMobileSharePageTools(state.sharedSavePage.url)
  );
}
export const handleSavePageReturnToSourceApp = (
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
) => {
  logMobileShareStartup("returning from native share save", {
    platform: deps.services.nativeRuntime.platform,
    savePageState: deps.getState().nativeShareSavePageLoadingState,
    hasChildWebViewState: deps.getState().childWebViewState != null,
    currentWebViewUrl: deps.getState().currentWebViewUrl,
    globalHasAuthSession: deps.globalLogic.plugins.auth.state.hasAuthSession,
    hasNativeAuthSession: getNativeAuthSession(deps) != null,
    hasEffectiveNativeAuthSession: getEffectiveNativeAuthSession(deps) != null,
  });
  if (deps.save.nativeShareSaveReturnTimeout) {
    clearTimeout(deps.save.nativeShareSaveReturnTimeout);
    deps.save.nativeShareSaveReturnTimeout = null;
  }
  returnToDashboardFromSaveOverlay(deps);
};
