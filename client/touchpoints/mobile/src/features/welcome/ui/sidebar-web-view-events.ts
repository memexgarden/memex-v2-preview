import type {
  ShouldStartLoadRequest,
  WebViewNavigation,
  WebViewNavigationEvent,
  WebViewMessageEvent,
  WebViewOpenWindowEvent,
  WebViewRenderProcessGoneEvent,
} from "react-native-webview/lib/WebViewTypes";
import { MOBILE_AUTH_STATE_SYNC_MESSAGE_TYPE } from "@app/common/features/auth/mobile-auth-state-bridge";
import {
  MOBILE_AUTH_REQUIRED_MESSAGE_TYPE,
  MOBILE_AUTH_SESSION_SYNC_MESSAGE_TYPE,
} from "@app/common/features/auth/mobile-auth-session-bridge";
import {
  MOBILE_PAGE_BRIDGE_MAX_MESSAGE_LENGTH,
  MOBILE_SIDEBAR_PANEL_MESSAGE_TYPE,
  MOBILE_SIDEBAR_READY_MESSAGE_TYPE,
} from "@app/common/features/mobile-browser/page-bridge-protocol";
import { MOBILE_UPGRADE_REQUEST_MESSAGE_TYPE } from "@app/common/features/entitlements/mobile-upgrade-bridge";
import { MOBILE_RESTORE_PURCHASE_REQUEST_MESSAGE_TYPE } from "@app/common/features/entitlements/mobile-restore-purchase-bridge";
import { MOBILE_SHARE_REQUEST_MESSAGE_TYPE } from "@app/common/features/mobile-share/mobile-share-bridge";
import {
  MOBILE_BROWSER_ACTION_SIDEBAR_VISIBILITY_MESSAGE_TYPE,
  MOBILE_BROWSER_NAVIGATION_COMMAND_MESSAGE_TYPE,
  MOBILE_BROWSER_OPEN_EXTERNAL_URL_MESSAGE_TYPE,
  MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE,
  MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_ERROR_REPORT_MESSAGE_TYPE,
  MOBILE_HOTKEY_DIAGNOSTIC_MESSAGE_TYPE,
  MOBILE_IMAGE_FULLSCREEN_REQUEST_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE,
  MOBILE_SAVE_URL_REQUEST_MESSAGE_TYPE,
  MOBILE_VIBRATION_REQUEST_MESSAGE_TYPE,
  isMobileShellColorThemeChangedEvent,
} from "@app/common/features/mobile-browser/mobile-browser-bridge";
import {
  parseMobileWebViewBridgeMessage,
  shouldOpenUrlInMobileWebViewBrowser,
} from "./mobile-webview-bridge";
import {
  isHttpUrl,
  isInternalWebViewUrl,
  isMobileSidebarPageUrl,
  isTopFrameNavigation,
} from "../utils/web-view-urls";
import type { WelcomeScreenContext } from "./welcome-screen-sessions";
import { getMobileDashboardUrl } from "./native-session-values";
import {
  runNativeRestorePurchase,
  runNativeShare,
  runNativeUpgrade,
} from "./native-bridge-requests";
import {
  captureMobileWebViewError,
  reportWebViewRuntimeError,
} from "./web-view-error-reports";
import {
  handleImageFullscreenRequest,
  openExternalHttpUrl,
} from "./main-web-view-navigation";
import { handleChildBackNavigationRequest } from "./child-web-view-page";
import { updateMobileActionSidebarVisibility } from "./action-sidebar-visibility";
import { requestAuthFromWebViewSurface } from "./auth-prompt";
import {
  applySidebarPanelRequest,
  handleSidebarViewReady,
  isTrustedSidebarViewMessage,
  openUrlFromSidebarView,
  relaySidebarMessageToChild,
  resetSidebarView,
  runSidebarSaveUrlRequest,
} from "./sidebar-view";
import { isAuthSessionNavigation } from "./auth-web-view-events";
import { handleTrustedAuthSessionSync } from "./main-web-view-messages";

/**
 * Messages from the sidebar view: the page relay, its panel, and the
 * trusted requests the in-page sidebar used to send. Taken only from the
 * sidebar page on the instance origin.
 */
export const handleSidebarWebViewMessage = (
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
    | "auth"
  >,
  event: WebViewMessageEvent,
) => {
  const data = event.nativeEvent.data;
  if (
    !deps.getState().childWebViewState ||
    data.length > MOBILE_PAGE_BRIDGE_MAX_MESSAGE_LENGTH ||
    !isTrustedSidebarViewMessage(deps, event)
  ) {
    return;
  }
  const message = parseMobileWebViewBridgeMessage(data);
  if (!message) {
    return;
  }
  switch (message.type) {
    case MOBILE_SIDEBAR_READY_MESSAGE_TYPE:
      handleSidebarViewReady(deps);
      return;
    case MOBILE_SIDEBAR_PANEL_MESSAGE_TYPE:
      applySidebarPanelRequest(deps, message);
      return;
    case MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE:
      if (isMobileShellColorThemeChangedEvent(message.event)) {
        deps.globalLogic.setColorThemeFromWebRuntime(
          message.event.args[0].colorTheme,
          message.event.args[0].colorThemePreference,
        );
        return;
      }
      relaySidebarMessageToChild(deps, message);
      return;
    case MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE:
    case MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE:
      relaySidebarMessageToChild(deps, message);
      return;
    case MOBILE_AUTH_STATE_SYNC_MESSAGE_TYPE:
      void deps.globalLogic.plugins.auth.setWebAuthState({
        hasAuthSession: message.hasAuthSession,
        userId: message.userId ?? null,
        remainingUsageBalanceMicros:
          message.remainingUsageBalanceMicros ?? null,
      });
      return;
    case MOBILE_AUTH_SESSION_SYNC_MESSAGE_TYPE:
      handleTrustedAuthSessionSync(deps, message);
      return;
    case MOBILE_AUTH_REQUIRED_MESSAGE_TYPE:
      requestAuthFromWebViewSurface(deps, message.reason, "sidebar");
      return;
    case MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE:
      openUrlFromSidebarView(deps, message);
      return;
    case MOBILE_BROWSER_OPEN_EXTERNAL_URL_MESSAGE_TYPE:
      openExternalHttpUrl(deps, message.url);
      return;
    case MOBILE_SAVE_URL_REQUEST_MESSAGE_TYPE:
      runSidebarSaveUrlRequest(deps, message);
      return;
    case MOBILE_UPGRADE_REQUEST_MESSAGE_TYPE:
      void runNativeUpgrade(
        deps,
        { requestId: message.requestId, source: message.source },
        "sidebar",
      );
      return;
    case MOBILE_RESTORE_PURCHASE_REQUEST_MESSAGE_TYPE:
      void runNativeRestorePurchase(
        deps,
        { requestId: message.requestId, source: message.source },
        "sidebar",
      );
      return;
    case MOBILE_SHARE_REQUEST_MESSAGE_TYPE:
      void runNativeShare(
        deps,
        {
          requestId: message.requestId,
          source: message.source,
          title: message.title,
          text: message.text,
          url: message.url,
        },
        "sidebar",
      );
      return;
    case MOBILE_IMAGE_FULLSCREEN_REQUEST_MESSAGE_TYPE:
      handleImageFullscreenRequest(deps, message);
      return;
    case MOBILE_VIBRATION_REQUEST_MESSAGE_TYPE:
      deps.services.nativeInteraction.vibrate(message.pattern);
      return;
    case MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE:
      deps.sidebar.sidebarViewHasOpenOverlay = message.hasOpenOverlay;
      return;
    case MOBILE_BROWSER_NAVIGATION_COMMAND_MESSAGE_TYPE:
      if (message.command === "back") {
        handleChildBackNavigationRequest(deps);
      } else {
        deps.getInputs().childWebViewRef.current?.goForward();
      }
      return;
    case MOBILE_BROWSER_ACTION_SIDEBAR_VISIBILITY_MESSAGE_TYPE:
      if (message.reason === "user-preference") {
        updateMobileActionSidebarVisibility(deps, message.isVisible);
      }
      return;
    case MOBILE_CONTENT_SCRIPT_ERROR_REPORT_MESSAGE_TYPE:
      reportWebViewRuntimeError(deps, message, "sidebar");
      return;
    case MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE:
      deps.services.errorHandling.captureError(new Error(message.error), {
        context: "sidebar-view:boot",
        errorClass: "yellow",
      });
      return;
    case MOBILE_HOTKEY_DIAGNOSTIC_MESSAGE_TYPE:
      console.warn("[mobile-hotkey-diagnostic]", message);
      return;
  }
};
/** A new sidebar document: it is not ready until it says so. */
export const handleSidebarWebViewLoadStart = (
  deps: Pick<WelcomeScreenContext, "getState" | "setState" | "sidebar">,
  event: WebViewNavigationEvent,
) => {
  resetSidebarView(deps);
  deps.sidebar.sidebarViewNavigationUrl = event.nativeEvent.url;
};
export const handleSidebarNavigationStateChange = (
  deps: Pick<WelcomeScreenContext, "sidebar">,
  navigationState: WebViewNavigation,
) => {
  deps.sidebar.sidebarViewNavigationUrl = navigationState.url;
};
/**
 * The sidebar view stays on its own page. Other web links open in the
 * website view; every other scheme is blocked.
 */
export const handleSidebarShouldStartLoad = (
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
  request: ShouldStartLoadRequest,
) => {
  if (isAuthSessionNavigation(deps, request.url)) {
    return false;
  }
  if (!isTopFrameNavigation(request)) {
    return isHttpUrl(request.url) || isInternalWebViewUrl(request.url);
  }
  if (isMobileSidebarPageUrl(request.url, getMobileDashboardUrl(deps))) {
    return true;
  }
  if (shouldOpenUrlInMobileWebViewBrowser(request.url)) {
    openUrlFromSidebarView(deps, { url: request.url });
  }
  return false;
};
/** No new windows: a web link opens in the website view. */
export const handleSidebarOpenWindow = (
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
  event: WebViewOpenWindowEvent,
) => {
  const targetUrl = event.nativeEvent.targetUrl;
  if (targetUrl && shouldOpenUrlInMobileWebViewBrowser(targetUrl)) {
    openUrlFromSidebarView(deps, { url: targetUrl });
  }
};
export const handleSidebarWebViewRenderProcessGone = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "getState" | "setState" | "sidebar"
  >,
  event: WebViewRenderProcessGoneEvent,
) => {
  captureMobileWebViewError(
    deps,
    `sidebar-view:render-process-gone:${event.nativeEvent.didCrash ? "crash" : "killed"}`,
    new Error("Sidebar WebView render process gone"),
  );
  resetSidebarView(deps);
  deps.setState({
    sidebarViewReloadKey: deps.getState().sidebarViewReloadKey + 1,
  });
};
