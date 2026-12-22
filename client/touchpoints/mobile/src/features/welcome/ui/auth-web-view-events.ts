import type {
  ShouldStartLoadRequest,
  WebViewNavigation,
  WebViewMessageEvent,
  WebViewOpenWindowEvent,
} from "react-native-webview/lib/WebViewTypes";
import { MOBILE_OAUTH_REQUEST_MESSAGE_TYPE } from "@app/common/features/auth/mobile-oauth-bridge";
import { MOBILE_AUTH_STATE_SYNC_MESSAGE_TYPE } from "@app/common/features/auth/mobile-auth-state-bridge";
import { MOBILE_AUTH_SESSION_SYNC_MESSAGE_TYPE } from "@app/common/features/auth/mobile-auth-session-bridge";
import { MOBILE_UPGRADE_REQUEST_MESSAGE_TYPE } from "@app/common/features/entitlements/mobile-upgrade-bridge";
import { MOBILE_RESTORE_PURCHASE_REQUEST_MESSAGE_TYPE } from "@app/common/features/entitlements/mobile-restore-purchase-bridge";
import { MOBILE_SHARE_REQUEST_MESSAGE_TYPE } from "@app/common/features/mobile-share/mobile-share-bridge";
import { MOBILE_SELECT_INSTANCE_REQUEST_MESSAGE_TYPE } from "@app/common/features/self-hosting/mobile-instance-bridge";
import {
  MOBILE_BROWSER_NAVIGATION_COMMAND_MESSAGE_TYPE,
  MOBILE_BROWSER_OPEN_EXTERNAL_URL_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE,
  MOBILE_IMAGE_FULLSCREEN_REQUEST_MESSAGE_TYPE,
} from "@app/common/features/mobile-browser/types";
import { MOBILE_VIBRATION_REQUEST_MESSAGE_TYPE } from "@app/common/features/mobile-browser/services/types";
import { parseMobileWebViewBridgeMessage } from "./mobile-webview-bridge";
import { isHttpUrl, isSameOriginAsDashboard } from "../utils/web-view-urls";
import { hasAuthSessionFragment } from "../utils/mobile-auth-urls";
import type { WelcomeScreenContext } from "./welcome-screen-sessions";
import { getMobileDashboardUrl } from "./native-session-values";
import {
  isInstanceSelectionRequestAllowed,
  runInstanceSelection,
  runNativeRestorePurchase,
  runNativeShare,
  runNativeUpgrade,
} from "./native-bridge-requests";
import {
  handleImageFullscreenRequest,
  openExternalHttpUrl,
} from "./main-web-view-navigation";
import { openPendingChildWebViewWithNativeSession } from "./child-web-view-page";
import {
  completeAuthWebViewSignIn,
  isTrustedAuthWebViewMessage,
} from "./auth-prompt";
import { runNativeOAuth } from "./native-oauth-sign-in";

export const handleAuthWebViewMessage = (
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
  if (!isTrustedAuthWebViewMessage(deps, event)) {
    return;
  }
  const message = parseMobileWebViewBridgeMessage(event.nativeEvent.data);
  if (!message) {
    return;
  }
  if (message.type === MOBILE_VIBRATION_REQUEST_MESSAGE_TYPE) {
    deps.services.nativeInteraction.vibrate(message.pattern);
    return;
  }
  if (message.type === MOBILE_OAUTH_REQUEST_MESSAGE_TYPE) {
    void runNativeOAuth(deps, message, "auth");
    return;
  }
  if (message.type === MOBILE_SELECT_INSTANCE_REQUEST_MESSAGE_TYPE) {
    if (
      isInstanceSelectionRequestAllowed(
        deps,
        event.nativeEvent.url,
        deps.auth.authWebViewNavigationUrl ??
          deps.getState().authWebViewState?.url,
      )
    ) {
      void runInstanceSelection(deps, message, "auth");
    }
    return;
  }
  if (message.type === MOBILE_AUTH_STATE_SYNC_MESSAGE_TYPE) {
    void deps.globalLogic.plugins.auth.setWebAuthState({
      hasAuthSession: message.hasAuthSession,
      userId: message.userId ?? null,
      remainingUsageBalanceMicros: message.remainingUsageBalanceMicros ?? null,
    });
    return;
  }
  if (message.type === MOBILE_AUTH_SESSION_SYNC_MESSAGE_TYPE) {
    deps.globalLogic.plugins.auth.setNativeAuthSession(message.session);
    if (message.session) {
      completeAuthWebViewSignIn(deps, message.session);
      openPendingChildWebViewWithNativeSession(deps, message.session);
    }
    return;
  }
  if (message.type === MOBILE_UPGRADE_REQUEST_MESSAGE_TYPE) {
    void runNativeUpgrade(
      deps,
      {
        requestId: message.requestId,
        source: message.source,
      },
      "auth",
    );
    return;
  }
  if (message.type === MOBILE_RESTORE_PURCHASE_REQUEST_MESSAGE_TYPE) {
    void runNativeRestorePurchase(
      deps,
      {
        requestId: message.requestId,
        source: message.source,
      },
      "auth",
    );
    return;
  }
  if (message.type === MOBILE_SHARE_REQUEST_MESSAGE_TYPE) {
    void runNativeShare(
      deps,
      {
        requestId: message.requestId,
        source: message.source,
        title: message.title,
        text: message.text,
        url: message.url,
      },
      "auth",
    );
    return;
  }
  if (message.type === MOBILE_BROWSER_NAVIGATION_COMMAND_MESSAGE_TYPE) {
    if (message.command === "back") {
      deps.getInputs().authWebViewRef.current?.goBack();
    } else {
      deps.getInputs().authWebViewRef.current?.goForward();
    }
    return;
  }
  if (message.type === MOBILE_BROWSER_OPEN_EXTERNAL_URL_MESSAGE_TYPE) {
    openExternalHttpUrl(deps, message.url);
    return;
  }
  if (message.type === MOBILE_IMAGE_FULLSCREEN_REQUEST_MESSAGE_TYPE) {
    handleImageFullscreenRequest(deps, message);
    return;
  }
  if (message.type === MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE) {
    deps.services.errorHandling.captureError(new Error(message.error), {
      context: "auth-webview:sidebar-runtime-boot",
      errorClass: "yellow",
    });
  }
};
export const handleAuthWebViewOpenWindow = (
  deps: Pick<WelcomeScreenContext, "services">,
  event: WebViewOpenWindowEvent,
) => {
  const targetUrl = event.nativeEvent.targetUrl;
  if (!targetUrl || !isHttpUrl(targetUrl)) {
    return;
  }
  void deps.services.nativeLinking.openUrl(targetUrl);
};
export const handleAuthWebViewNavigationStateChange = (
  deps: Pick<WelcomeScreenContext, "auth">,
  navigationState: WebViewNavigation,
) => {
  deps.auth.authWebViewNavigationUrl = navigationState.url;
};
/**
 * A navigation to a Memex page with a session in its fragment: that page
 * would sign the shared origin storage into the session's account.
 */
export function isAuthSessionNavigation(
  deps: Pick<WelcomeScreenContext, "services">,
  url: string,
): boolean {
  return (
    isSameOriginAsDashboard(url, getMobileDashboardUrl(deps)) &&
    hasAuthSessionFragment(url)
  );
}
export const handleAuthShouldStartLoad = (
  deps: Pick<WelcomeScreenContext, "services">,
  request: ShouldStartLoadRequest,
) => {
  return !isAuthSessionNavigation(deps, request.url);
};
