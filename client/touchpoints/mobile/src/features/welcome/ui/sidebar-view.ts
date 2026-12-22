import type { WebViewMessageEvent } from "react-native-webview/lib/WebViewTypes";
import {
  MOBILE_SIDEBAR_PAGE_CONTEXT_MESSAGE_TYPE,
  MOBILE_SIDEBAR_PAGE_HELPER_READY_MESSAGE_TYPE,
  MOBILE_SIDEBAR_PAGE_PATH,
  MOBILE_SIDEBAR_PANEL_MESSAGE_TYPE,
  type MobileSidebarCommandMessage,
  type MobileSidebarPageContext,
  type MobileSidebarPanelMessage,
} from "@app/common/features/mobile-browser/page-bridge-protocol";
import { getMobilePageBridgeDocumentKey } from "@app/common/features/mobile-browser/mobile-browser-bridge";
import {
  buildMobileWebViewUrl,
  shouldOpenUrlInMobileWebViewBrowser,
} from "./mobile-webview-bridge";
import { resolveMobileViewerDestinationUrl } from "./mobile-navigation-stack";
import { keepSaveUrlRequestPending } from "./mobile-save-url-state";
import { buildMobileNativeBridgeDispatchScript } from "../utils/native-dispatch-scripts";
import { buildDocumentGuardedScript } from "../utils/web-view-injected-scripts";
import {
  isHttpUrl,
  isMobileSidebarPageUrl,
  isSameOriginAsDashboard,
  isYouTubeUrl,
} from "../utils/web-view-urls";
import type { MobileSidebarRelayMessage } from "./welcome-screen-state";
import {
  MOBILE_SIDEBAR_QUEUE_MAX_LENGTH,
  MOBILE_SIDEBAR_QUEUE_MAX_MESSAGES,
} from "./welcome-screen-helpers";
import type { WelcomeScreenContext } from "./welcome-screen-sessions";
import {
  getEffectiveNativeAuthSession,
  getMobileDashboardUrl,
} from "./native-session-values";
import {
  dispatchBrowserBridgeMessageToWebView,
  injectJavaScriptIntoWebViewSurface,
} from "./web-view-surface-scripts";
import { setChildWebViewState } from "./welcome-screen-state-updates";
import { openUrlInMainWebView } from "./main-web-view-navigation";
import {
  childPageUrl,
  closeChildWebView,
  openUrlInChildWebView,
} from "./child-web-view-page";
import { updateMobileActionSidebarVisibility } from "./action-sidebar-visibility";
import { registerSaveUrlRequest } from "./save-url-requests";
import { finishNativeShareSaveRequest } from "./native-share-save";

/** The sidebar view's page on the instance origin, hosted or self-hosted. */
export function sidebarViewUrl(deps: Pick<WelcomeScreenContext, "services">) {
  return buildMobileWebViewUrl(
    deps.services.nativeRuntime.getMobileWebAppUrl(MOBILE_SIDEBAR_PAGE_PATH),
    { mobilePlatform: deps.services.nativeRuntime.platform },
  );
}
/**
 * The sidebar view is trusted while the sending frame is on the instance
 * origin and its top-level page, as native events report it, is the
 * sidebar page. Android reports only the sender's origin.
 */
export function isTrustedSidebarViewMessage(
  deps: Pick<WelcomeScreenContext, "services" | "sidebar">,
  event: WebViewMessageEvent,
): boolean {
  return (
    isSameOriginAsDashboard(
      event.nativeEvent.url,
      getMobileDashboardUrl(deps),
    ) &&
    isMobileSidebarPageUrl(
      deps.sidebar.sidebarViewNavigationUrl,
      getMobileDashboardUrl(deps),
    )
  );
}
/**
 * Sends a page helper message to the sidebar view, or holds it until the
 * sidebar view is ready. The queue is bounded; a full queue drops it.
 */
export function sendToSidebarView(
  deps: Pick<WelcomeScreenContext, "getInputs" | "sidebar">,
  message: MobileSidebarRelayMessage | MobileSidebarCommandMessage,
  length: number,
) {
  if (deps.sidebar.isSidebarViewReady) {
    dispatchBrowserBridgeMessageToWebView(deps, "sidebar", message);
    return;
  }
  if (
    deps.sidebar.pendingSidebarMessages.length >=
      MOBILE_SIDEBAR_QUEUE_MAX_MESSAGES ||
    deps.sidebar.pendingSidebarMessagesLength + length >
      MOBILE_SIDEBAR_QUEUE_MAX_LENGTH
  ) {
    return;
  }
  deps.sidebar.pendingSidebarMessages.push(message);
  deps.sidebar.pendingSidebarMessagesLength += length;
}
export function clearPendingSidebarMessages(
  deps: Pick<WelcomeScreenContext, "sidebar">,
) {
  deps.sidebar.pendingSidebarMessages = [];
  deps.sidebar.pendingSidebarMessagesLength = 0;
}
/**
 * Tells the sidebar view which page the website view shows, from native
 * navigation state only. Sent when it changed since the last one.
 */
export function syncSidebarPageContext(
  deps: Pick<
    WelcomeScreenContext,
    "getInputs" | "getState" | "child" | "main" | "sidebar"
  >,
) {
  const childWebViewState = deps.getState().childWebViewState;
  if (!deps.sidebar.isSidebarViewReady || !childWebViewState) {
    return;
  }
  const context: MobileSidebarPageContext = {
    url: childPageUrl(deps),
    title: deps.child.childMainFrameTitle,
    documentKey: deps.child.childDocumentKey,
    canGoBack:
      (childWebViewState.navigationState?.canGoBack ?? false) ||
      deps.main.dashboardReturnState != null,
    canGoForward: childWebViewState.navigationState?.canGoForward ?? false,
    isLoading: childWebViewState.isLoading,
    savedUrl: childWebViewState.savedUrl ?? null,
  };
  const serializedContext = JSON.stringify(context);
  if (serializedContext === deps.sidebar.lastSentSidebarPageContext) {
    return;
  }
  deps.sidebar.lastSentSidebarPageContext = serializedContext;
  dispatchBrowserBridgeMessageToWebView(deps, "sidebar", {
    type: MOBILE_SIDEBAR_PAGE_CONTEXT_MESSAGE_TYPE,
    context,
  });
}
/**
 * Tells a ready sidebar view that the current document's page helper is
 * listening, after the page context of that document. A sidebar view that
 * gets ready later hears it in `handleSidebarViewReady`.
 */
export function sendPageHelperReadyToSidebarView(
  deps: Pick<
    WelcomeScreenContext,
    "getInputs" | "getState" | "child" | "main" | "sidebar"
  >,
) {
  if (
    !deps.sidebar.isSidebarViewReady ||
    deps.child.childPageHelperReadyDocumentKey !== deps.child.childDocumentKey
  ) {
    return;
  }
  syncSidebarPageContext(deps);
  dispatchBrowserBridgeMessageToWebView(deps, "sidebar", {
    type: MOBILE_SIDEBAR_PAGE_HELPER_READY_MESSAGE_TYPE,
    documentKey: deps.child.childDocumentKey,
  });
}
export function handleSidebarViewReady(
  deps: Pick<
    WelcomeScreenContext,
    "getInputs" | "getState" | "child" | "main" | "sidebar"
  >,
) {
  deps.sidebar.isSidebarViewReady = true;
  deps.sidebar.lastSentSidebarPageContext = null;
  syncSidebarPageContext(deps);
  sendPageHelperReadyToSidebarView(deps);
  const pendingMessages = deps.sidebar.pendingSidebarMessages;
  clearPendingSidebarMessages(deps);
  for (const message of pendingMessages) {
    dispatchBrowserBridgeMessageToWebView(deps, "sidebar", message);
  }
}
/** A sidebar view that is not loaded or not open, and its queue. */
export function resetSidebarView(
  deps: Pick<WelcomeScreenContext, "getState" | "setState" | "sidebar">,
) {
  deps.sidebar.isSidebarViewReady = false;
  deps.sidebar.sidebarViewHasOpenOverlay = false;
  deps.sidebar.sidebarViewNavigationUrl = null;
  deps.sidebar.lastSentSidebarPageContext = null;
  clearPendingSidebarMessages(deps);
  if (deps.getState().sidebarPanel.isOpen) {
    deps.setState({
      sidebarPanel: { ...deps.getState().sidebarPanel, isOpen: false },
    });
  }
}
/** Without a website view there is no sidebar view and no page. */
export const releaseSidebarViewWithoutChild = (
  deps: Pick<
    WelcomeScreenContext,
    "getState" | "setState" | "child" | "sidebar"
  >,
) => {
  if (deps.getState().childWebViewState) {
    return;
  }
  deps.child.childMainFrameUrl = null;
  deps.child.childMainFrameTitle = null;
  deps.child.childPageHelperReadyDocumentKey = null;
  resetSidebarView(deps);
};
export function applySidebarPanelRequest(
  deps: Pick<WelcomeScreenContext, "services" | "setState">,
  message: MobileSidebarPanelMessage,
) {
  if (message.layout === "side" && message.sideWidthPx == null) {
    deps.services.errorHandling.captureMessage(
      "The sidebar view asked for a side panel without a width",
      { context: "sidebar-view:panel" },
    );
    return;
  }
  deps.setState({
    sidebarPanel: {
      isOpen: message.request === "open",
      layout: message.layout,
      sideWidthPx:
        message.layout === "side" ? (message.sideWidthPx ?? null) : null,
    },
  });
}
/** Closes the panel and tells the sidebar view, which owns its own UI. */
export function closeSidebarPanel(
  deps: Pick<
    WelcomeScreenContext,
    "getInputs" | "getState" | "setState" | "sidebar"
  >,
) {
  const panel = deps.getState().sidebarPanel;
  deps.setState({ sidebarPanel: { ...panel, isOpen: false } });
  if (deps.sidebar.isSidebarViewReady && panel.layout) {
    dispatchBrowserBridgeMessageToWebView(deps, "sidebar", {
      type: MOBILE_SIDEBAR_PANEL_MESSAGE_TYPE,
      request: "close",
      layout: panel.layout,
      sideWidthPx: panel.sideWidthPx ?? undefined,
    });
  }
}
/**
 * Sends a sidebar view message to the website view only for the document
 * it names, and only into the page at that document's native URL: a
 * script injected during a navigation can run in the next document. A
 * message dropped in an in-page URL change is sent again by the sidebar
 * view on the new page context.
 */
export function relaySidebarMessageToChild(
  deps: Pick<WelcomeScreenContext, "getInputs" | "getState" | "child">,
  message: MobileSidebarRelayMessage,
) {
  const pageUrl = childPageUrl(deps);
  if (
    !pageUrl ||
    getMobilePageBridgeDocumentKey(message) !== deps.child.childDocumentKey
  ) {
    return;
  }
  let script: string;
  try {
    if (new URL(pageUrl).origin === "null") {
      return;
    }
    script = buildDocumentGuardedScript(
      pageUrl,
      buildMobileNativeBridgeDispatchScript(message),
    );
  } catch {
    return;
  }
  injectJavaScriptIntoWebViewSurface(deps, "child", script);
}
/** Links from the sidebar view open in the website view, or Memex viewer links in the main view. */
export function openUrlFromSidebarView(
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
  params: {
    url: string;
    savedUrl?: string;
    selectorId?: string;
  },
) {
  if (!shouldOpenUrlInMobileWebViewBrowser(params.url)) {
    return;
  }
  const viewerDestinationUrl = resolveMobileViewerDestinationUrl({
    url: params.url,
    dashboardUrl: getMobileDashboardUrl(deps),
  });
  if (viewerDestinationUrl) {
    closeChildWebView(deps);
    openUrlInMainWebView(deps, viewerDestinationUrl, {
      returnToDashboard: true,
    });
    return;
  }
  if (isYouTubeUrl(params.url)) {
    updateMobileActionSidebarVisibility(deps, true);
  }
  openUrlInChildWebView(deps, params.url, {
    savedUrl: params.savedUrl,
    selectorId: params.selectorId,
  });
}
/** Saves a web page the sidebar view asked for, with the native session. */
export function runSidebarSaveUrlRequest(
  deps: Pick<
    WelcomeScreenContext,
    | "services"
    | "globalLogic"
    | "getInputs"
    | "getState"
    | "setState"
    | "getSignal"
    | "child"
    | "runtime"
    | "save"
  >,
  params: { requestId: string; url: string },
) {
  if (!isHttpUrl(params.url)) {
    return;
  }
  registerSaveUrlRequest(deps, {
    requestId: params.requestId,
    url: params.url,
    source: "child-runtime",
    phase: "sent",
  });
  setChildWebViewState(deps, (state) =>
    keepSaveUrlRequestPending(state, params.url, "child-runtime"),
  );
  void (async () => {
    const authSession = getEffectiveNativeAuthSession(deps);
    if (!authSession) {
      finishNativeShareSaveRequest(deps, {
        requestId: params.requestId,
        errorMessage: "Sign in required to save this URL.",
      });
      return;
    }

    const lifecycle = {
      request: deps.save.saveUrlRequests[params.requestId],
      signal: deps.getSignal(),
    };
    try {
      await deps.getInputs().background.welcome.saveSidebarPage({
        url: params.url,
        authSession,
      });
      finishNativeShareSaveRequest(deps, {
        requestId: params.requestId,
        lifecycle,
      });
    } catch (error) {
      const errorCode =
        error instanceof Error &&
        typeof (error as Error & { errorCode?: unknown }).errorCode === "string"
          ? (error as Error & { errorCode?: string }).errorCode
          : undefined;
      finishNativeShareSaveRequest(deps, {
        requestId: params.requestId,
        errorMessage: error instanceof Error ? error.message : String(error),
        errorCode,
        lifecycle,
      });
    }
  })();
}
