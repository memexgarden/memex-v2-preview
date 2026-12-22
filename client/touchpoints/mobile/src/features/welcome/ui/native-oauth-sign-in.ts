import { type MobileOAuthBridgeRequest } from "@app/common/features/auth/mobile-oauth-bridge";
import { isMatchingOAuthCallbackUrl } from "../utils/auth-callback-routing";
import { MobileBrowserWebViewSurface } from "../utils/web-view-state-types";
import { shouldUseEmbeddedOAuthOverlay } from "../utils/mobile-auth-urls";
import { nativeOAuthFailure } from "./welcome-screen-helpers";
import type { WelcomeScreenContext } from "./welcome-screen-sessions";
import { getMobileOAuthCallbackUrl } from "./native-session-values";
import { setOAuthOverlayState } from "./welcome-screen-state-updates";
import {
  completeNativeOAuthSession,
  dispatchOAuthResult,
} from "./native-oauth-results";

export const runNativeOAuth = async (
  deps: Pick<
    WelcomeScreenContext,
    | "services"
    | "globalLogic"
    | "getInputs"
    | "getState"
    | "setState"
    | "getSignal"
    | "oauth"
  >,
  request: MobileOAuthBridgeRequest,
  target: MobileBrowserWebViewSurface = "main",
) => {
  if (deps.oauth.nativeSignInInFlight) {
    dispatchOAuthResult(
      deps,
      {
        requestId: request.requestId,
        provider: request.provider,
        error: "Another OAuth request is already in progress",
      },
      target,
    );
    return;
  }
  const signal = deps.getSignal();
  deps.oauth.nativeSignInInFlight = true;
  let unsubscribeAuthSession: (() => void) | null = null;
  let overlayOpened = false;
  try {
    if (
      !isMatchingOAuthCallbackUrl(
        request.returnUrl,
        getMobileOAuthCallbackUrl(deps),
      )
    ) {
      throw new Error("Unregistered mobile sign-in callback");
    }
    const authorizeUrl = await deps.services.nativeOAuth.requestAuthorizeUrl({
      provider: request.provider,
      callbackUrl: getMobileOAuthCallbackUrl(deps),
      scopes: request.scopes,
      linkAccessToken: request.linkAccessToken,
    });
    if (signal.aborted) return;
    if (
      shouldUseEmbeddedOAuthOverlay(
        request.provider,
        deps.services.nativeRuntime.platform,
      )
    ) {
      setOAuthOverlayState(deps, {
        mode: "bridge",
        provider: request.provider,
        requestId: request.requestId,
        callbackUrl: request.returnUrl,
        authorizeUrl,
        targetSurface: target,
        error: null,
      });
      overlayOpened = true;
      return;
    }
    let capturedDeepLinkUrl: string | null = null;
    unsubscribeAuthSession = deps.services.nativeLinking.subscribeToUrls(
      (url) => {
        if (isMatchingOAuthCallbackUrl(url, request.returnUrl)) {
          capturedDeepLinkUrl = url;
        }
      },
    );
    const authSessionResult =
      await deps.services.nativeAuthBrowser.openAuthSession(
        authorizeUrl,
        request.returnUrl,
      );
    const resultUrl =
      authSessionResult.status === "success" &&
      typeof authSessionResult.url === "string"
        ? authSessionResult.url
        : null;
    const callbackUrl = resultUrl ?? capturedDeepLinkUrl;
    if (!callbackUrl) {
      throw new Error(
        authSessionResult.status === "cancelled"
          ? "OAuth login cancelled"
          : "OAuth login failed",
      );
    }
    deps.oauth.lastHandledOAuthCallbackUrl = callbackUrl;
    const session = await completeNativeOAuthSession(deps, callbackUrl);
    if (signal.aborted) return;
    dispatchOAuthResult(
      deps,
      {
        requestId: request.requestId,
        provider: request.provider,
        session,
      },
      target,
    );
  } catch (error) {
    if (signal.aborted) return;
    deps.oauth.pendingExternalOAuth = null;
    deps.oauth.nativeSignInInFlight = false;
    dispatchOAuthResult(
      deps,
      {
        requestId: request.requestId,
        provider: request.provider,
        ...nativeOAuthFailure(error),
      },
      target,
    );
  } finally {
    unsubscribeAuthSession?.();
    if (!overlayOpened) deps.oauth.nativeSignInInFlight = false;
  }
};
