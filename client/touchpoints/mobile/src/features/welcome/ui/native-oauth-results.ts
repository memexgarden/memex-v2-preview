import { type MobileOAuthBridgeResult } from "@app/common/features/auth/mobile-oauth-bridge";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import { buildMobileOAuthResultDispatchScript } from "../utils/native-dispatch-scripts";
import { buildWebOAuthCompletionUrl } from "../utils/mobile-auth-urls";
import { MobileBrowserWebViewSurface } from "../utils/web-view-state-types";
import type { WelcomeScreenDeps } from "./welcome-screen-sessions";
import {
  getMobileAuthUrl,
  getMobileOAuthCallbackUrl,
} from "./native-session-values";
import { injectJavaScriptIntoWebViewSurface } from "./web-view-surface-scripts";
import { setOAuthOverlayState } from "./welcome-screen-state-updates";

/** Results of native OAuth sign-ins: answers to the page, the overlay and the completed session. */
export type NativeOAuthResultDeps = WelcomeScreenDeps<
  "getInputs" | "getState" | "globalLogic" | "services" | "setState",
  "oauth"
>;

export const dispatchOAuthResult = (
  deps: NativeOAuthResultDeps,
  result: MobileOAuthBridgeResult,
  target: MobileBrowserWebViewSurface = "main",
) => {
  injectJavaScriptIntoWebViewSurface(
    deps.base,
    target,
    buildMobileOAuthResultDispatchScript(
      result,
      new URL(getMobileAuthUrl(deps.base)).origin,
    ),
  );
};
export const closeOAuthOverlay = (
  deps: NativeOAuthResultDeps,
  error?: string,
) => {
  const overlayState = deps.base.getState().oauthOverlayState;
  if (!overlayState) return;
  setOAuthOverlayState(deps.base, null);
  deps.oauth.nativeSignInInFlight = false;
  if (error && overlayState.mode === "bridge" && overlayState.requestId) {
    dispatchOAuthResult(
      deps,
      {
        requestId: overlayState.requestId,
        provider: overlayState.provider,
        error,
      },
      overlayState.targetSurface,
    );
  }
};
export const navigateWebViewToOAuthCompletion = (
  deps: NativeOAuthResultDeps,
  callbackUrl: string,
) => {
  if (new URL(callbackUrl).searchParams.has("memex_native_oauth")) {
    deps.oauth.pendingNativeOAuthResume = callbackUrl;
  }
  const completionUrl = buildWebOAuthCompletionUrl({
    callbackUrl,
    mobileOAuthCallbackUrl: getMobileOAuthCallbackUrl(deps.base),
    mobileAuthUrl: getMobileAuthUrl(deps.base),
    mobilePlatform: deps.base.services.nativeRuntime.platform,
  });
  const serializedUrl = JSON.stringify(completionUrl);
  deps.base
    .getInputs()
    .webViewRef.current?.injectJavaScript(
      `window.location.assign(${serializedUrl}); true;`,
    );
};
export const completeNativeOAuthSession = async (
  deps: NativeOAuthResultDeps,
  callbackUrl: string,
): Promise<AuthSessionPayload> => {
  const session =
    await deps.base.services.nativeOAuth.completeFromCallbackUrl(callbackUrl);
  deps.base.globalLogic.plugins.auth.setNativeAuthSession(session);
  return session;
};
export const handleOAuthOverlayClose = (deps: NativeOAuthResultDeps) => {
  closeOAuthOverlay(deps, "OAuth login cancelled");
};
export const handleOAuthOverlayError = (
  deps: NativeOAuthResultDeps,
  description: string,
) => {
  setOAuthOverlayState(deps.base, (currentState) =>
    currentState
      ? {
          ...currentState,
          error: description,
        }
      : currentState,
  );
};
