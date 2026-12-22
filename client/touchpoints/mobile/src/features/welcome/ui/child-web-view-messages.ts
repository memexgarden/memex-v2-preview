import type { WebViewMessageEvent } from "react-native-webview/lib/WebViewTypes";
import {
  MOBILE_PAGE_BRIDGE_DOCUMENT_KEY_FIELD,
  MOBILE_PAGE_BRIDGE_MAX_MESSAGE_LENGTH,
  MOBILE_PAGE_HELPER_OPEN_SIDEBAR_MESSAGE_TYPE,
  MOBILE_SIDEBAR_COMMAND_MESSAGE_TYPE,
} from "@app/common/features/mobile-browser/page-bridge-protocol";
import {
  MOBILE_BROWSER_NAVIGATION_COMMAND_MESSAGE_TYPE,
  MOBILE_BROWSER_NAVIGATION_STATE_MESSAGE_TYPE,
  MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_ERROR_REPORT_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_BRIDGE_READY_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_UI_READY_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE,
  createMobileSelectorScrollRequestMessage,
  MOBILE_SIDEBAR_CHUNKS_REQUEST_MESSAGE_TYPE,
} from "@app/common/features/mobile-browser/mobile-browser-bridge";
import {
  MOBILE_WEBVIEW_DOCUMENT_STARTED_MESSAGE_TYPE,
  parseMobileWebViewBridgeMessage,
  type MobileWebViewDocumentStartedMessage,
  shouldOpenUrlInMobileWebViewBrowser,
} from "./mobile-webview-bridge";
import { shouldInjectMobileContentScriptIntoUrl } from "../utils/screen-helpers";
import { logMobileShareStartup } from "./mobile-share-startup-log";
import { isAllowedPageHelperMessage } from "./welcome-screen-helpers";
import type { WelcomeScreenDeps } from "./welcome-screen-sessions";
import { getMobileDashboardUrl } from "./native-session-values";
import { dispatchBrowserBridgeMessageToWebView } from "./web-view-surface-scripts";
import {
  setChildRuntimeErrorMessage,
  setChildWebViewState,
} from "./welcome-screen-state-updates";
import {
  allowChildErrorReport,
  reportWebViewRuntimeError,
} from "./web-view-error-reports";
import {
  buildChildNavigationStateForContentScript,
  injectSidebarChunksIntoChildWebView,
} from "./child-content-script-injection";
import { failSavedChildRuntime } from "./child-content-script-source";
import {
  childPageUrl,
  handleChildBackNavigationRequest,
} from "./child-web-view-page";
import { scheduleNativeShareSaveReturn } from "./native-share-save";
import {
  sendPageHelperReadyToSidebarView,
  sendToSidebarView,
} from "./sidebar-view";

/** Messages of the page helper and the content script runtime in the website view. */
export type ChildWebViewMessageDeps = WelcomeScreenDeps<
  | "getInputs"
  | "getSignal"
  | "getState"
  | "globalLogic"
  | "registerCleanup"
  | "services"
  | "setState",
  "auth" | "child" | "main" | "runtime" | "save" | "share" | "sidebar"
>;

/**
 * Android delivers messages from every frame, ad iframes included, and
 * reports the sender's origin. Only the main frame's origin is accepted.
 * iOS delivers main-frame messages only.
 */
export function isChildMessageFromMainFrame(
  deps: ChildWebViewMessageDeps,
  event: WebViewMessageEvent,
): boolean {
  if (deps.base.services.nativeRuntime.platform !== "android") {
    return true;
  }
  const pageUrl = childPageUrl(deps);
  if (!pageUrl) {
    return false;
  }
  try {
    const senderOrigin = new URL(event.nativeEvent.url).origin;
    return senderOrigin !== "null" && senderOrigin === new URL(pageUrl).origin;
  } catch {
    return false;
  }
}
/**
 * The app's own document-start script says a document started. Its URL
 * comes from native navigation, never from the page.
 */
export function handleChildDocumentStarted(
  deps: ChildWebViewMessageDeps,
  message: MobileWebViewDocumentStartedMessage,
) {
  const childWebViewState = deps.base.getState().childWebViewState;
  const url = childPageUrl(deps);
  if (!childWebViewState || !url || !shouldOpenUrlInMobileWebViewBrowser(url)) {
    return;
  }
  const shouldWaitForChildRuntime = shouldInjectMobileContentScriptIntoUrl(
    url,
    getMobileDashboardUrl(deps.base),
  );
  deps.base.setState({
    childDocumentReadyState: {
      type: MOBILE_WEBVIEW_DOCUMENT_STARTED_MESSAGE_TYPE,
      url,
      documentId: message.documentId,
    },
    childWebViewState: shouldWaitForChildRuntime
      ? childWebViewState
      : {
          ...childWebViewState,
          isRuntimeReady: true,
        },
  });
}
/**
 * The website view runs any site's scripts next to the page helper, so
 * the app takes only the page helper's message types from it, relays RPC
 * to the sidebar view and keeps every privileged message for Memex pages.
 */
export const handleChildWebViewMessage = (
  deps: ChildWebViewMessageDeps,
  event: WebViewMessageEvent,
) => {
  const data = event.nativeEvent.data;
  if (
    !deps.base.getState().childWebViewState ||
    data.length > MOBILE_PAGE_BRIDGE_MAX_MESSAGE_LENGTH
  ) {
    return;
  }
  const message = parseMobileWebViewBridgeMessage(data);
  if (!message) {
    return;
  }
  // Not filtered by origin: on Android the new document can announce
  // itself before its load start reports the new origin.
  if (message.type === MOBILE_WEBVIEW_DOCUMENT_STARTED_MESSAGE_TYPE) {
    handleChildDocumentStarted(deps, message);
    return;
  }
  if (
    !isAllowedPageHelperMessage(message) ||
    !isChildMessageFromMainFrame(deps, event)
  ) {
    return;
  }
  switch (message.type) {
    case MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE:
    case MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE:
    case MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE:
      // Bound to the document that sent it, whatever the page says.
      sendToSidebarView(
        deps,
        {
          ...message,
          [MOBILE_PAGE_BRIDGE_DOCUMENT_KEY_FIELD]: deps.child.childDocumentKey,
        },
        data.length,
      );
      return;
    case MOBILE_PAGE_HELPER_OPEN_SIDEBAR_MESSAGE_TYPE:
      sendToSidebarView(
        deps,
        {
          type: MOBILE_SIDEBAR_COMMAND_MESSAGE_TYPE,
          action: message.action,
          selectorId: message.selectorId,
          triggerViewportY: message.triggerViewportY,
        },
        data.length,
      );
      // A sidebar view that is still loading opens its panel itself
      // once it runs the command; until then the page stays usable.
      if (
        deps.sidebar.isSidebarViewReady &&
        deps.base.getState().sidebarPanel.layout != null
      ) {
        deps.base.setState({
          sidebarPanel: {
            ...deps.base.getState().sidebarPanel,
            isOpen: true,
          },
        });
      }
      return;
    case MOBILE_SIDEBAR_CHUNKS_REQUEST_MESSAGE_TYPE:
      injectSidebarChunksIntoChildWebView(deps, message);
      return;
    case MOBILE_BROWSER_NAVIGATION_COMMAND_MESSAGE_TYPE:
      if (message.command === "back") {
        handleChildBackNavigationRequest(deps);
      } else {
        deps.base.getInputs().childWebViewRef.current?.goForward();
      }
      return;
    case MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE:
      deps.child.childWebViewHasOpenOverlay = message.hasOpenOverlay;
      return;
    case MOBILE_CONTENT_SCRIPT_ERROR_REPORT_MESSAGE_TYPE:
      if (allowChildErrorReport(deps)) {
        reportWebViewRuntimeError(deps, message, "child");
      }
      return;
    case MOBILE_CONTENT_SCRIPT_UI_READY_MESSAGE_TYPE:
      handleChildRuntimeUiReady(deps);
      return;
    case MOBILE_CONTENT_SCRIPT_BRIDGE_READY_MESSAGE_TYPE:
      handleChildRuntimeBridgeReady(deps);
      return;
    case MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE:
      handleChildRuntimeBridgeError(deps, message.error);
      return;
  }
};
export function handleChildRuntimeUiReady(deps: ChildWebViewMessageDeps) {
  if (
    !deps.base.getState().childWebViewState ||
    deps.runtime.failedChildContentScriptInjection != null
  ) {
    return;
  }
  deps.runtime.childContentScriptInjectionAttempt = null;
  logMobileShareStartup("child runtime ui ready", {
    childUrl: deps.base.getState().childWebViewState?.url,
    childNavigationUrl:
      deps.base.getState().childWebViewState?.navigationState?.url,
    savePageState: deps.base.getState().nativeShareSavePageLoadingState,
  });
  setChildRuntimeErrorMessage(deps.base, null);
  setChildWebViewState(deps.base, (state) =>
    state
      ? {
          ...state,
          isRuntimeReady: true,
        }
      : state,
  );
  if (deps.base.getState().nativeShareSavePageLoadingState === "saved") {
    scheduleNativeShareSaveReturn(deps);
  }
}
export function handleChildRuntimeBridgeReady(deps: ChildWebViewMessageDeps) {
  deps.child.childPageHelperReadyDocumentKey = deps.child.childDocumentKey;
  sendPageHelperReadyToSidebarView(deps);
  logMobileShareStartup("child runtime bridge ready", {
    childUrl: deps.base.getState().childWebViewState?.url,
    childNavigationUrl:
      deps.base.getState().childWebViewState?.navigationState?.url,
    hasInjection: deps.runtime.lastChildContentScriptInjection != null,
  });
  if (!deps.runtime.lastChildContentScriptInjection) {
    return;
  }
  const latestNavigationState =
    deps.base.getState().childWebViewState?.navigationState ??
    (deps.main.dashboardReturnState
      ? {
          type: MOBILE_BROWSER_NAVIGATION_STATE_MESSAGE_TYPE,
          url: deps.main.dashboardReturnState.currentUrl,
          canGoBack: false,
          canGoForward: false,
        }
      : null);
  if (latestNavigationState) {
    dispatchBrowserBridgeMessageToWebView(
      deps.base,
      "child",
      buildChildNavigationStateForContentScript(deps, latestNavigationState),
    );
  }
  const selectorId = deps.base.getState().childWebViewState?.selectorId;
  if (selectorId) {
    dispatchBrowserBridgeMessageToWebView(
      deps.base,
      "child",
      createMobileSelectorScrollRequestMessage(selectorId),
    );
    setChildWebViewState(deps.base, (state) =>
      state && state.selectorId === selectorId
        ? {
            ...state,
            selectorId: undefined,
          }
        : state,
    );
  }
}
export function handleChildRuntimeBridgeError(
  deps: ChildWebViewMessageDeps,
  errorMessage: string,
) {
  // UI mount messages can arrive after a failed boot. Neither proves
  // recovery, and reinjecting the same runtime repeats it.
  deps.runtime.failedChildContentScriptInjection =
    deps.runtime.lastChildContentScriptInjection ??
    deps.runtime.failedChildContentScriptInjection;
  const currentAttempt = deps.runtime.childContentScriptInjectionAttempt;
  if (currentAttempt) {
    currentAttempt.reportedStalled = true;
    currentAttempt.lastAttemptAt = Date.now();
  }
  setChildWebViewState(deps.base, (state) =>
    state
      ? {
          ...state,
          isRuntimeReady: false,
        }
      : state,
  );
  if (allowChildErrorReport(deps)) {
    deps.base.services.errorHandling.captureError(new Error(errorMessage), {
      context: "child-webview:sidebar-runtime-boot",
      errorClass: "yellow",
    });
  }
  if (deps.base.getState().nativeShareSavePageLoadingState === "saved") {
    failSavedChildRuntime(
      deps,
      `Saved, but the page tools failed to load: ${errorMessage}`,
    );
  }
}
