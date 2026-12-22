import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import { getJwtSubject } from "~/utils/jwt";
import { MOBILE_SAVE_URL_RESULT_MESSAGE_TYPE } from "@app/common/features/mobile-browser/mobile-browser-bridge";
import { applySaveUrlResultToChildWebViewState } from "./mobile-save-url-state";
import {
  createSaveUrlSentPillState,
  MOBILE_SAVE_URL_REQUEST_TIMEOUT_MS,
  MOBILE_SAVE_URL_SENT_PILL_FALLBACK_MS,
  MOBILE_SAVE_URL_SENT_PILL_MS,
  SaveUrlRequestState,
} from "../utils/save-url-request-values";
import { doesAuthSessionMatchApiUrl } from "../utils/mobile-auth-urls";
import { logMobileShareStartup } from "./mobile-share-startup-log";
import type { WelcomeScreenDeps } from "./welcome-screen-sessions";
import {
  getEffectiveNativeAuthSession,
  getMobileDashboardUrl,
  getNativeApiUrl,
  getNativeAuthSession,
} from "./native-session-values";
import { dispatchBrowserBridgeMessageToWebView } from "./web-view-surface-scripts";
import {
  setChildWebViewState,
  setNativeShareSavePageLoadingState,
  setSaveUrlRequestFailureState,
  setSaveUrlSentPillState,
} from "./welcome-screen-state-updates";
import { resetChildContentScriptInjectionState } from "./child-content-script-injection";
import {
  clearMainWebViewReadyFallbackTimeout,
  ensureDashboardInMainWebView,
} from "./main-web-view-navigation";
import { closeChildWebView } from "./child-web-view-page";

/** Save URL requests: their timeouts, failures, sent pill and sessions. */
export type SaveUrlRequestDeps = WelcomeScreenDeps<
  | "getInputs"
  | "getSignal"
  | "getState"
  | "globalLogic"
  | "registerCleanup"
  | "services"
  | "setState",
  "child" | "main" | "runtime" | "save"
>;

export const scheduleSaveUrlSentPillDismiss = (
  deps: SaveUrlRequestDeps,
  id: string,
  delayMs = MOBILE_SAVE_URL_SENT_PILL_MS,
) => {
  if (deps.save.saveUrlSentPillTimeout) {
    clearTimeout(deps.save.saveUrlSentPillTimeout);
  }
  deps.save.saveUrlSentPillTimeout = setTimeout(() => {
    setSaveUrlSentPillState(deps.base, (state) =>
      state?.id === id ? null : state,
    );
    deps.save.saveUrlSentPillTimeout = null;
  }, delayMs);
};
export const showSaveUrlSentPill = (deps: SaveUrlRequestDeps, url: string) => {
  const nextState = createSaveUrlSentPillState(url);
  if (deps.save.saveUrlSentPillTimeout) {
    clearTimeout(deps.save.saveUrlSentPillTimeout);
    deps.save.saveUrlSentPillTimeout = null;
  }
  setSaveUrlSentPillState(deps.base, nextState);
  scheduleSaveUrlSentPillDismiss(
    deps,
    nextState.id,
    MOBILE_SAVE_URL_SENT_PILL_FALLBACK_MS,
  );
};
export const handleSaveUrlRequestFailure = (
  deps: SaveUrlRequestDeps,
  params: {
    requestId: string;
    url: string;
    errorMessage: string;
    errorCode?: string;
  },
) => {
  deps.base.services.errorHandling.captureError(
    new Error(params.errorMessage),
    {
      context: "Mobile share URL save request failed",
      errorClass: "red",
    },
  );
  const failureState = {
    requestId: params.requestId,
    url: params.url,
    errorMessage: params.errorMessage,
    errorCode: params.errorCode,
  };
  logMobileShareStartup("save failure state", {
    requestId: params.requestId,
    errorMessage: params.errorMessage,
    errorCode: params.errorCode,
    savePageState: deps.base.getState().nativeShareSavePageLoadingState,
    globalHasAuthSession:
      deps.base.globalLogic.plugins.auth.state.hasAuthSession,
    hasNativeAuthSession: getNativeAuthSession(deps.base) != null,
    hasEffectiveNativeAuthSession:
      getEffectiveNativeAuthSession(deps.base) != null,
  });
  deps.base.setState({
    nativeShareSavePageLoadingState: null,
    saveUrlRequestFailureState: failureState,
  });
};
export const armSaveUrlRequestTimeout = (
  deps: SaveUrlRequestDeps,
  requestId: string,
) => {
  const request = deps.save.saveUrlRequests[requestId];
  if (!request) {
    return;
  }
  const existingTimeout = deps.save.saveUrlRequestTimeouts[requestId];
  if (existingTimeout) {
    clearTimeout(existingTimeout);
  }
  deps.save.saveUrlRequestTimeouts[requestId] = setTimeout(() => {
    const pendingRequest = deps.save.saveUrlRequests[requestId];
    if (!pendingRequest) {
      return;
    }
    if (
      pendingRequest.source === "native-share" &&
      deps.base.getState().sharedSavePage?.requestId !== requestId
    ) {
      delete deps.save.saveUrlRequests[requestId];
      delete deps.save.saveUrlRequestTimeouts[requestId];
      return;
    }
    logMobileShareStartup("native share save timeout", {
      source: pendingRequest.source,
      phase: pendingRequest.phase,
      hasEffectiveNativeAuthSession:
        getEffectiveNativeAuthSession(deps.base) != null,
      savePageState: deps.base.getState().nativeShareSavePageLoadingState,
    });
    delete deps.save.saveUrlRequests[requestId];
    delete deps.save.saveUrlRequestTimeouts[requestId];
    if (pendingRequest.source === "native-share") {
      setNativeShareSavePageLoadingState(deps.base, null);
      handleSaveUrlRequestFailure(deps, {
        requestId,
        url: pendingRequest.url,
        errorMessage: "Saving this shared URL timed out.",
      });
      return;
    }
    dispatchBrowserBridgeMessageToWebView(deps.base, "sidebar", {
      type: MOBILE_SAVE_URL_RESULT_MESSAGE_TYPE,
      requestId,
      url: pendingRequest.url,
      ok: false,
      error: "Saving this shared URL timed out.",
    });
    setChildWebViewState(deps.base, (state) =>
      applySaveUrlResultToChildWebViewState(state, {
        url: pendingRequest.url,
        ok: false,
        source: pendingRequest.source,
      }),
    );
  }, MOBILE_SAVE_URL_REQUEST_TIMEOUT_MS);
};
export const markSaveUrlRequestSent = (
  deps: SaveUrlRequestDeps,
  requestId: string,
) => {
  const request = deps.save.saveUrlRequests[requestId];
  if (!request) {
    return;
  }
  if (request.phase === "sent") {
    return;
  }
  request.phase = "sent";
  armSaveUrlRequestTimeout(deps, requestId);
};
export const failQueuedNativeShareSaveRequest = (
  deps: SaveUrlRequestDeps,
  requestId: string,
  errorMessage: string,
) => {
  const request = deps.save.saveUrlRequests[requestId];
  if (!request) {
    return;
  }
  delete deps.save.saveUrlRequests[requestId];
  setNativeShareSavePageLoadingState(deps.base, null);
  handleSaveUrlRequestFailure(deps, {
    requestId,
    url: request.url,
    errorMessage,
  });
};
export const registerSaveUrlRequest = (
  deps: SaveUrlRequestDeps,
  params: {
    requestId: string;
    url: string;
    source: SaveUrlRequestState["source"];
    phase: SaveUrlRequestState["phase"];
  },
) => {
  deps.save.saveUrlRequests[params.requestId] = {
    url: params.url,
    source: params.source,
    phase: params.phase,
  };
  if (params.phase === "sent") {
    armSaveUrlRequestTimeout(deps, params.requestId);
  }
};
export const syncSaveQueueSession = (deps: SaveUrlRequestDeps) => {
  deps.base.getInputs().background.linkSaveQueue.resume();
};
export const resumeSaveQueue = (deps: SaveUrlRequestDeps) =>
  deps.base.getInputs().background.linkSaveQueue.resume();
export const requestFeaturebaseJwtToken = (
  deps: SaveUrlRequestDeps,
): Promise<string | undefined> => {
  return Promise.resolve(undefined);
};
export const returnToDashboardFromSaveFailure = (deps: SaveUrlRequestDeps) => {
  setSaveUrlRequestFailureState(deps.base, null);
  closeChildWebView(deps);
  ensureDashboardInMainWebView(deps);
};
export const returnToDashboardFromSaveOverlay = (deps: SaveUrlRequestDeps) => {
  deps.base.setState({ sharedSavePage: null });
  logMobileShareStartup("save overlay go back pressed", {
    savePageState: deps.base.getState().nativeShareSavePageLoadingState,
    hasSaveFailure: deps.base.getState().saveUrlRequestFailureState != null,
    hasChildWebViewState: deps.base.getState().childWebViewState != null,
    currentWebViewUrl: deps.base.getState().currentWebViewUrl,
    dashboardUrl: getMobileDashboardUrl(deps.base),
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
  deps.main.dashboardReturnState = null;
  deps.child.pendingChildWebViewOpen = null;
  resetChildContentScriptInjectionState(deps);
  deps.base.setState({
    childWebViewState: null,
    nativeShareSavePageLoadingState: null,
    childRuntimeErrorMessage: null,
    saveUrlRequestFailureState: null,
    mainWebViewError: null,
  });
  deps.main.pendingDashboardRefreshAfterLinkSave = true;
  ensureDashboardInMainWebView(deps);
};
export async function refreshNativeSaveSession(
  deps: SaveUrlRequestDeps,
  previous: AuthSessionPayload,
) {
  const apiUrl = getNativeApiUrl(deps.base);
  const userId = getJwtSubject(previous.accessToken);
  const refreshed =
    await deps.base.services.nativeOAuth.refreshAuthSession(previous);
  const current = getEffectiveNativeAuthSession(deps.base);
  if (
    !current ||
    !userId ||
    getJwtSubject(current.accessToken) !== userId ||
    getNativeApiUrl(deps.base) !== apiUrl
  ) {
    throw new Error("Your sign-in changed. Try the action again.");
  }
  if (current !== previous) return current;
  if (
    getJwtSubject(refreshed.accessToken) !== userId ||
    !doesAuthSessionMatchApiUrl(refreshed, apiUrl)
  ) {
    throw new Error("Your sign-in changed. Try the action again.");
  }
  deps.base.globalLogic.plugins.auth.setNativeAuthSession(refreshed);
  return refreshed;
}
/** Clears the timers and open requests that must not outlive the Logic. */
export const cleanupTransientRequests = (deps: SaveUrlRequestDeps) => {
  clearMainWebViewReadyFallbackTimeout(deps);
  for (const timeoutId of Object.values(deps.save.saveUrlRequestTimeouts)) {
    clearTimeout(timeoutId);
  }
  deps.save.saveUrlRequestTimeouts = {};
  if (deps.save.saveUrlSentPillTimeout) {
    clearTimeout(deps.save.saveUrlSentPillTimeout);
    deps.save.saveUrlSentPillTimeout = null;
  }
  if (deps.save.nativeShareSaveReturnTimeout) {
    clearTimeout(deps.save.nativeShareSaveReturnTimeout);
    deps.save.nativeShareSaveReturnTimeout = null;
  }
  for (const request of Object.values(deps.save.featurebaseJwtRequests)) {
    clearTimeout(request.timeoutId);
    request.resolve(undefined);
  }
  deps.save.featurebaseJwtRequests = {};
};
