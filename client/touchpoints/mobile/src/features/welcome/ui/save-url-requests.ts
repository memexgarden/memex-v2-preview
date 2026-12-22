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
import type { WelcomeScreenContext } from "./welcome-screen-sessions";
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

export const scheduleSaveUrlSentPillDismiss = (
  deps: Pick<WelcomeScreenContext, "getState" | "setState" | "save">,
  id: string,
  delayMs = MOBILE_SAVE_URL_SENT_PILL_MS,
) => {
  if (deps.save.saveUrlSentPillTimeout) {
    clearTimeout(deps.save.saveUrlSentPillTimeout);
  }
  deps.save.saveUrlSentPillTimeout = setTimeout(() => {
    setSaveUrlSentPillState(deps, (state) => (state?.id === id ? null : state));
    deps.save.saveUrlSentPillTimeout = null;
  }, delayMs);
};
export const showSaveUrlSentPill = (
  deps: Pick<WelcomeScreenContext, "getState" | "setState" | "save">,
  url: string,
) => {
  const nextState = createSaveUrlSentPillState(url);
  if (deps.save.saveUrlSentPillTimeout) {
    clearTimeout(deps.save.saveUrlSentPillTimeout);
    deps.save.saveUrlSentPillTimeout = null;
  }
  setSaveUrlSentPillState(deps, nextState);
  scheduleSaveUrlSentPillDismiss(
    deps,
    nextState.id,
    MOBILE_SAVE_URL_SENT_PILL_FALLBACK_MS,
  );
};
export const handleSaveUrlRequestFailure = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "globalLogic" | "getState" | "setState"
  >,
  params: {
    requestId: string;
    url: string;
    errorMessage: string;
    errorCode?: string;
  },
) => {
  deps.services.errorHandling.captureError(new Error(params.errorMessage), {
    context: "Mobile share URL save request failed",
    errorClass: "red",
  });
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
    savePageState: deps.getState().nativeShareSavePageLoadingState,
    globalHasAuthSession: deps.globalLogic.plugins.auth.state.hasAuthSession,
    hasNativeAuthSession: getNativeAuthSession(deps) != null,
    hasEffectiveNativeAuthSession: getEffectiveNativeAuthSession(deps) != null,
  });
  deps.setState({
    nativeShareSavePageLoadingState: null,
    saveUrlRequestFailureState: failureState,
  });
};
const armSaveUrlRequestTimeout = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "globalLogic" | "getInputs" | "getState" | "setState" | "save"
  >,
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
      deps.getState().sharedSavePage?.requestId !== requestId
    ) {
      delete deps.save.saveUrlRequests[requestId];
      delete deps.save.saveUrlRequestTimeouts[requestId];
      return;
    }
    logMobileShareStartup("native share save timeout", {
      source: pendingRequest.source,
      phase: pendingRequest.phase,
      hasEffectiveNativeAuthSession:
        getEffectiveNativeAuthSession(deps) != null,
      savePageState: deps.getState().nativeShareSavePageLoadingState,
    });
    delete deps.save.saveUrlRequests[requestId];
    delete deps.save.saveUrlRequestTimeouts[requestId];
    if (pendingRequest.source === "native-share") {
      setNativeShareSavePageLoadingState(deps, null);
      handleSaveUrlRequestFailure(deps, {
        requestId,
        url: pendingRequest.url,
        errorMessage: "Saving this shared URL timed out.",
      });
      return;
    }
    dispatchBrowserBridgeMessageToWebView(deps, "sidebar", {
      type: MOBILE_SAVE_URL_RESULT_MESSAGE_TYPE,
      requestId,
      url: pendingRequest.url,
      ok: false,
      error: "Saving this shared URL timed out.",
    });
    setChildWebViewState(deps, (state) =>
      applySaveUrlResultToChildWebViewState(state, {
        url: pendingRequest.url,
        ok: false,
        source: pendingRequest.source,
      }),
    );
  }, MOBILE_SAVE_URL_REQUEST_TIMEOUT_MS);
};
export const markSaveUrlRequestSent = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "globalLogic" | "getInputs" | "getState" | "setState" | "save"
  >,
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
  deps: Pick<
    WelcomeScreenContext,
    "services" | "globalLogic" | "getState" | "setState" | "save"
  >,
  requestId: string,
  errorMessage: string,
) => {
  const request = deps.save.saveUrlRequests[requestId];
  if (!request) {
    return;
  }
  delete deps.save.saveUrlRequests[requestId];
  setNativeShareSavePageLoadingState(deps, null);
  handleSaveUrlRequestFailure(deps, {
    requestId,
    url: request.url,
    errorMessage,
  });
};
export const registerSaveUrlRequest = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "globalLogic" | "getInputs" | "getState" | "setState" | "save"
  >,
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
export const syncSaveQueueSession = (
  deps: Pick<WelcomeScreenContext, "getInputs">,
) => {
  deps.getInputs().background.linkSaveQueue.resume();
};
export const resumeSaveQueue = (
  deps: Pick<WelcomeScreenContext, "getInputs">,
) => deps.getInputs().background.linkSaveQueue.resume();
export const requestFeaturebaseJwtToken = (): Promise<string | undefined> => {
  return Promise.resolve(undefined);
};
export const returnToDashboardFromSaveFailure = (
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
  setSaveUrlRequestFailureState(deps, null);
  closeChildWebView(deps);
  ensureDashboardInMainWebView(deps);
};
export const returnToDashboardFromSaveOverlay = (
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
  deps.setState({ sharedSavePage: null });
  logMobileShareStartup("save overlay go back pressed", {
    savePageState: deps.getState().nativeShareSavePageLoadingState,
    hasSaveFailure: deps.getState().saveUrlRequestFailureState != null,
    hasChildWebViewState: deps.getState().childWebViewState != null,
    currentWebViewUrl: deps.getState().currentWebViewUrl,
    dashboardUrl: getMobileDashboardUrl(deps),
    globalHasAuthSession: deps.globalLogic.plugins.auth.state.hasAuthSession,
    hasNativeAuthSession: getNativeAuthSession(deps) != null,
    hasEffectiveNativeAuthSession: getEffectiveNativeAuthSession(deps) != null,
  });
  if (deps.save.nativeShareSaveReturnTimeout) {
    clearTimeout(deps.save.nativeShareSaveReturnTimeout);
    deps.save.nativeShareSaveReturnTimeout = null;
  }
  deps.main.dashboardReturnState = null;
  deps.child.pendingChildWebViewOpen = null;
  resetChildContentScriptInjectionState(deps);
  deps.setState({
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
  deps: Pick<WelcomeScreenContext, "services" | "globalLogic">,
  previous: AuthSessionPayload,
) {
  const apiUrl = getNativeApiUrl(deps);
  const userId = getJwtSubject(previous.accessToken);
  const refreshed =
    await deps.services.nativeOAuth.refreshAuthSession(previous);
  const current = getEffectiveNativeAuthSession(deps);
  if (
    !current ||
    !userId ||
    getJwtSubject(current.accessToken) !== userId ||
    getNativeApiUrl(deps) !== apiUrl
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
  deps.globalLogic.plugins.auth.setNativeAuthSession(refreshed);
  return refreshed;
}
/** Clears the timers and open requests that must not outlive the Logic. */
export const cleanupTransientRequests = (
  deps: Pick<WelcomeScreenContext, "main" | "save">,
) => {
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
