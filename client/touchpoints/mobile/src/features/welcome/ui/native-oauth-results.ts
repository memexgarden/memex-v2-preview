import { type MobileOAuthBridgeResult } from "@app/common/features/auth/mobile-oauth-bridge";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import { buildMobileOAuthResultDispatchScript } from "../utils/native-dispatch-scripts";
import { buildWebOAuthCompletionUrl } from "../utils/mobile-auth-urls";
import { MobileBrowserWebViewSurface } from "../utils/web-view-state-types";
import type { WelcomeScreenContext } from "./welcome-screen-sessions";
import {
  getMobileAuthUrl,
  getMobileOAuthCallbackUrl,
} from "./native-session-values";
import { injectJavaScriptIntoWebViewSurface } from "./web-view-surface-scripts";
import { setOAuthOverlayState } from "./welcome-screen-state-updates";

export const dispatchOAuthResult = (
  deps: Pick<WelcomeScreenContext, "services" | "getInputs">,
  result: MobileOAuthBridgeResult,
  target: MobileBrowserWebViewSurface = "main",
) => {
  injectJavaScriptIntoWebViewSurface(
    deps,
    target,
    buildMobileOAuthResultDispatchScript(
      result,
      new URL(getMobileAuthUrl(deps)).origin,
    ),
  );
};
export const closeOAuthOverlay = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "getInputs" | "getState" | "setState" | "oauth"
  >,
  error?: string,
) => {
  const overlayState = deps.getState().oauthOverlayState;
  if (!overlayState) return;
  setOAuthOverlayState(deps, null);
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
  deps: Pick<WelcomeScreenContext, "services" | "getInputs" | "oauth">,
  callbackUrl: string,
) => {
  if (new URL(callbackUrl).searchParams.has("memex_native_oauth")) {
    deps.oauth.pendingNativeOAuthResume = callbackUrl;
  }
  const completionUrl = buildWebOAuthCompletionUrl({
    callbackUrl,
    mobileOAuthCallbackUrl: getMobileOAuthCallbackUrl(deps),
    mobileAuthUrl: getMobileAuthUrl(deps),
    mobilePlatform: deps.services.nativeRuntime.platform,
  });
  const serializedUrl = JSON.stringify(completionUrl);
  deps
    .getInputs()
    .webViewRef.current?.injectJavaScript(
      `window.location.assign(${serializedUrl}); true;`,
    );
};
export const completeNativeOAuthSession = async (
  deps: Pick<WelcomeScreenContext, "services" | "globalLogic">,
  callbackUrl: string,
): Promise<AuthSessionPayload> => {
  const session =
    await deps.services.nativeOAuth.completeFromCallbackUrl(callbackUrl);
  deps.globalLogic.plugins.auth.setNativeAuthSession(session);
  return session;
};
export const handleOAuthOverlayClose = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "getInputs" | "getState" | "setState" | "oauth"
  >,
) => {
  closeOAuthOverlay(deps, "OAuth login cancelled");
};
export const handleOAuthOverlayError = (
  deps: Pick<WelcomeScreenContext, "getState" | "setState">,
  description: string,
) => {
  setOAuthOverlayState(deps, (currentState) =>
    currentState
      ? {
          ...currentState,
          error: description,
        }
      : currentState,
  );
};
