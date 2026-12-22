import type { WebViewMessageEvent } from "react-native-webview/lib/WebViewTypes";
import {
  MOBILE_OAUTH_REQUEST_MESSAGE_TYPE,
  MOBILE_OAUTH_RESUME_MESSAGE_TYPE,
} from "@app/common/features/auth/mobile-oauth-bridge";
import { MOBILE_AUTH_STATE_SYNC_MESSAGE_TYPE } from "@app/common/features/auth/mobile-auth-state-bridge";
import {
  MOBILE_AUTH_REQUIRED_MESSAGE_TYPE,
  MOBILE_AUTH_SESSION_SYNC_MESSAGE_TYPE,
} from "@app/common/features/auth/mobile-auth-session-bridge";
import { MOBILE_UPGRADE_REQUEST_MESSAGE_TYPE } from "@app/common/features/entitlements/mobile-upgrade-bridge";
import { MOBILE_RESTORE_PURCHASE_REQUEST_MESSAGE_TYPE } from "@app/common/features/entitlements/mobile-restore-purchase-bridge";
import { MOBILE_SHARE_REQUEST_MESSAGE_TYPE } from "@app/common/features/mobile-share/mobile-share-bridge";
import { MOBILE_SELECT_INSTANCE_REQUEST_MESSAGE_TYPE } from "@app/common/features/self-hosting/mobile-instance-bridge";
import {
  MOBILE_BROWSER_ACTION_SIDEBAR_VISIBILITY_MESSAGE_TYPE,
  MOBILE_BROWSER_NAVIGATION_COMMAND_MESSAGE_TYPE,
  MOBILE_BROWSER_OPEN_EXTERNAL_URL_MESSAGE_TYPE,
  MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE,
  MOBILE_BROWSER_NAVIGATION_STATE_MESSAGE_TYPE,
  MOBILE_DASHBOARD_BACK_STATE_MESSAGE_TYPE,
  MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_BRIDGE_READY_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_UI_READY_MESSAGE_TYPE,
  MOBILE_IMAGE_FULLSCREEN_REQUEST_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE,
  MOBILE_WEBVIEW_READY_MESSAGE_TYPE,
  isMobileShellColorThemeChangedEvent,
} from "@app/common/features/mobile-browser/types";
import {
  MOBILE_HOTKEY_DIAGNOSTIC_MESSAGE_TYPE,
  MOBILE_VIBRATION_REQUEST_MESSAGE_TYPE,
} from "@app/common/features/mobile-browser/services/types";
import {
  parseMobileWebViewBridgeMessage,
  type MobileWebViewBridgeMessage,
} from "./mobile-webview-bridge";
import {
  isMobileDashboardUrl,
  resolveMobileViewerDestinationUrl,
  updateMobileDashboardReturnState,
} from "./mobile-navigation-stack";
import { isYouTubeUrl } from "../utils/web-view-urls";
import type { WelcomeScreenContext } from "./welcome-screen-sessions";
import { getMobileDashboardUrl } from "./native-session-values";
import { dispatchBrowserBridgeMessageToWebView } from "./web-view-surface-scripts";
import {
  isInstanceSelectionRequestAllowed,
  runInstanceSelection,
  runNativeRestorePurchase,
  runNativeShare,
  runNativeUpgrade,
} from "./native-bridge-requests";
import { setHasResolvedInitialAuthState } from "./welcome-screen-state-updates";
import {
  handleImageFullscreenRequest,
  handleMainWebViewReady,
  isTrustedMainWebViewMessage,
  openExternalHttpUrl,
  openUrlInMainWebView,
} from "./main-web-view-navigation";
import {
  openPendingChildWebViewWithNativeSession,
  openUrlInChildWebView,
} from "./child-web-view-page";
import { updateMobileActionSidebarVisibility } from "./action-sidebar-visibility";
import {
  completeAuthWebViewSignIn,
  requestAuthFromWebViewSurface,
  shouldIgnoreStaleEmptyAuthSessionSync,
} from "./auth-prompt";
import { runNativeOAuth } from "./native-oauth-sign-in";
import { resumeNativeOAuth } from "./native-oauth-callbacks";
import { handleMobileBackNavigationRequest } from "./back-navigation";

/** A session report from a Memex page in the main or sidebar view. */
export function handleTrustedAuthSessionSync(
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
    | "auth"
  >,
  message: Extract<
    MobileWebViewBridgeMessage,
    { type: typeof MOBILE_AUTH_SESSION_SYNC_MESSAGE_TYPE }
  >,
) {
  setHasResolvedInitialAuthState(deps, true);
  if (
    !message.session &&
    shouldIgnoreStaleEmptyAuthSessionSync(deps, message.reason)
  ) {
    return;
  }
  deps.globalLogic.plugins.auth.setNativeAuthSession(message.session);
  if (message.session) {
    completeAuthWebViewSignIn(deps, message.session);
    openPendingChildWebViewWithNativeSession(deps, message.session);
  }
}
export const handleWebViewMessage = (
  deps: Pick<
    WelcomeScreenContext,
    | "services"
    | "globalLogic"
    | "getInputs"
    | "getState"
    | "setState"
    | "getSignal"
    | "registerCleanup"
    | "nativeBridge"
    | "child"
    | "main"
    | "runtime"
    | "save"
    | "auth"
    | "oauth"
  >,
  event: WebViewMessageEvent,
) => {
  if (!isTrustedMainWebViewMessage(deps, event)) {
    return;
  }
  const message = parseMobileWebViewBridgeMessage(event.nativeEvent.data);
  if (!message) {
    return;
  }
  if (message.type === MOBILE_WEBVIEW_READY_MESSAGE_TYPE) {
    handleMainWebViewReady(deps);
    return;
  }
  if (message.type === MOBILE_OAUTH_RESUME_MESSAGE_TYPE) {
    // The sender's origin is checked above; Android reports only
    // that, so the auth page's path and query come from native
    // navigation.
    const mainWebViewUrl =
      deps.main.mainWebViewNativeUrl ?? deps.getState().currentWebViewUrl;
    if (mainWebViewUrl) {
      void resumeNativeOAuth(deps, mainWebViewUrl);
    }
    return;
  }
  if (message.type === MOBILE_HOTKEY_DIAGNOSTIC_MESSAGE_TYPE) {
    console.warn("[mobile-hotkey-diagnostic]", message);
    return;
  }
  if (message.type === MOBILE_VIBRATION_REQUEST_MESSAGE_TYPE) {
    deps.services.nativeInteraction.vibrate(message.pattern);
    return;
  }
  if (message.type === MOBILE_OAUTH_REQUEST_MESSAGE_TYPE) {
    void runNativeOAuth(deps, message, "main");
    return;
  }
  if (message.type === MOBILE_SELECT_INSTANCE_REQUEST_MESSAGE_TYPE) {
    if (
      isInstanceSelectionRequestAllowed(
        deps,
        event.nativeEvent.url,
        deps.main.latestMainNavigationState?.url ??
          deps.getState().currentWebViewUrl,
      )
    ) {
      void runInstanceSelection(deps, message, "main");
    }
    return;
  }
  if (message.type === MOBILE_AUTH_STATE_SYNC_MESSAGE_TYPE) {
    setHasResolvedInitialAuthState(deps, true);
    void deps.globalLogic.plugins.auth.setWebAuthState({
      hasAuthSession: message.hasAuthSession,
      userId: message.userId ?? null,
      remainingUsageBalanceMicros: message.remainingUsageBalanceMicros ?? null,
    });
    return;
  }
  if (message.type === MOBILE_AUTH_SESSION_SYNC_MESSAGE_TYPE) {
    handleTrustedAuthSessionSync(deps, message);
    return;
  }
  if (message.type === MOBILE_AUTH_REQUIRED_MESSAGE_TYPE) {
    requestAuthFromWebViewSurface(deps, message.reason, "main");
    return;
  }
  if (message.type === MOBILE_UPGRADE_REQUEST_MESSAGE_TYPE) {
    void runNativeUpgrade(deps, {
      requestId: message.requestId,
      source: message.source,
    });
    return;
  }
  if (message.type === MOBILE_RESTORE_PURCHASE_REQUEST_MESSAGE_TYPE) {
    void runNativeRestorePurchase(deps, {
      requestId: message.requestId,
      source: message.source,
    });
    return;
  }
  if (message.type === MOBILE_SHARE_REQUEST_MESSAGE_TYPE) {
    void runNativeShare(deps, {
      requestId: message.requestId,
      source: message.source,
      title: message.title,
      text: message.text,
      url: message.url,
    });
    return;
  }
  if (message.type === MOBILE_IMAGE_FULLSCREEN_REQUEST_MESSAGE_TYPE) {
    handleImageFullscreenRequest(deps, message);
    return;
  }
  if (message.type === MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE) {
    deps.main.mainWebViewHasOpenOverlay = message.hasOpenOverlay;
    return;
  }
  if (message.type === MOBILE_DASHBOARD_BACK_STATE_MESSAGE_TYPE) {
    const currentMainWebViewUrl =
      deps.main.latestMainNavigationState?.url ??
      deps.getState().currentWebViewUrl;
    if (
      currentMainWebViewUrl != null &&
      isMobileDashboardUrl({
        url: currentMainWebViewUrl,
        dashboardUrl: getMobileDashboardUrl(deps),
      })
    ) {
      deps.main.dashboardCanConsumeBack = message.canConsumeBack;
    }
    return;
  }
  if (message.type === MOBILE_BROWSER_NAVIGATION_COMMAND_MESSAGE_TYPE) {
    if (message.command === "back") {
      if (
        !handleMobileBackNavigationRequest(deps, {
          consumeUnhandled: false,
        })
      ) {
        deps.getInputs().webViewRef.current?.goBack();
      }
    } else {
      deps.getInputs().webViewRef.current?.goForward();
    }
    return;
  }
  if (message.type === MOBILE_BROWSER_ACTION_SIDEBAR_VISIBILITY_MESSAGE_TYPE) {
    if (message.reason === "user-preference") {
      updateMobileActionSidebarVisibility(deps, message.isVisible);
    }
    return;
  }
  if (message.type === MOBILE_BROWSER_NAVIGATION_STATE_MESSAGE_TYPE) {
    if (
      !isMobileDashboardUrl({
        url: message.url,
        dashboardUrl: getMobileDashboardUrl(deps),
      })
    ) {
      deps.main.dashboardCanConsumeBack = false;
    }
    deps.main.latestMainNavigationState = message;
    deps.main.dashboardReturnState = updateMobileDashboardReturnState({
      state: deps.main.dashboardReturnState,
      navigationUrl: message.url,
    });
    return;
  }
  if (message.type === MOBILE_BROWSER_OPEN_EXTERNAL_URL_MESSAGE_TYPE) {
    openExternalHttpUrl(deps, message.url);
    return;
  }
  if (message.type === MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE) {
    const currentMainWebViewUrl =
      deps.main.latestMainNavigationState?.url ??
      deps.getState().currentWebViewUrl;
    const viewerDestinationUrl = resolveMobileViewerDestinationUrl({
      url: message.url,
      dashboardUrl: getMobileDashboardUrl(deps),
    });
    if (viewerDestinationUrl) {
      openUrlInMainWebView(deps, viewerDestinationUrl, {
        returnToDashboard: true,
      });
      return;
    }
    if (
      message.returnToDashboard === true ||
      (currentMainWebViewUrl != null &&
        isMobileDashboardUrl({
          url: currentMainWebViewUrl,
          dashboardUrl: getMobileDashboardUrl(deps),
        }))
    ) {
      if (isYouTubeUrl(message.url)) {
        updateMobileActionSidebarVisibility(deps, true);
      }
      openUrlInChildWebView(deps, message.url, {
        savedUrl: message.savedUrl,
        selectorId: message.selectorId,
      });
      return;
    }
    openUrlInMainWebView(deps, message.url, {
      returnToDashboard:
        message.returnToDashboard ??
        (currentMainWebViewUrl != null &&
          isMobileDashboardUrl({
            url: currentMainWebViewUrl,
            dashboardUrl: getMobileDashboardUrl(deps),
          })),
    });
    return;
  }
  if (message.type === MOBILE_CONTENT_SCRIPT_RPC_RESPONSE_MESSAGE_TYPE) {
    return;
  }
  if (message.type === MOBILE_CONTENT_SCRIPT_RPC_REQUEST_MESSAGE_TYPE) {
    return;
  }
  if (message.type === MOBILE_CONTENT_SCRIPT_RPC_EVENT_MESSAGE_TYPE) {
    if (isMobileShellColorThemeChangedEvent(message.event)) {
      deps.globalLogic.setColorThemeFromWebRuntime(
        message.event.args[0].colorTheme,
        message.event.args[0].colorThemePreference,
      );
      return;
    }
    return;
  }
  if (message.type === MOBILE_CONTENT_SCRIPT_BRIDGE_READY_MESSAGE_TYPE) {
    deps.main.isMainWebViewBridgeReady = true;
    const latestNavigationState = deps.main.latestMainNavigationState;
    if (latestNavigationState) {
      dispatchBrowserBridgeMessageToWebView(
        deps,
        "main",
        latestNavigationState,
      );
    }
    return;
  }
  if (message.type === MOBILE_CONTENT_SCRIPT_UI_READY_MESSAGE_TYPE) {
    return;
  }
  if (message.type === MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE) {
    deps.services.errorHandling.captureError(new Error(message.error), {
      context: "main-webview:sidebar-runtime-boot",
      errorClass: "yellow",
    });
    return;
  }
};
