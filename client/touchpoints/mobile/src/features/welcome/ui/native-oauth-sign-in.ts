import { type MobileOAuthBridgeRequest } from "@app/common/features/auth/mobile-oauth-bridge";
import { type SupportedMobileOAuthProvider } from "./mobile-webview-bridge";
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
  navigateWebViewToOAuthCompletion,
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
export const runNativeOAuthFallback = async (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "getInputs" | "getState" | "setState" | "getSignal" | "oauth"
  >,
  params: {
    authorizeUrl: string;
    provider: SupportedMobileOAuthProvider;
  },
) => {
  if (deps.oauth.nativeSignInInFlight) {
    return;
  }
  const signal = deps.getSignal();
  deps.oauth.nativeSignInInFlight = true;
  let authorizeUrl: string;
  try {
    authorizeUrl = await deps.services.nativeOAuth.requestAuthorizeUrl({
      provider: params.provider,
      callbackUrl: getMobileOAuthCallbackUrl(deps),
      scopes:
        new URL(params.authorizeUrl).searchParams.get("scopes") || undefined,
    });
    if (signal.aborted) {
      deps.oauth.nativeSignInInFlight = false;
      return;
    }
  } catch (error) {
    deps.oauth.nativeSignInInFlight = false;
    deps.services.errorHandling.captureError(error, {
      context: "Start mobile sign-in",
      errorClass: "yellow",
    });
    if (signal.aborted) return;
    const returnUrl = new URL(getMobileOAuthCallbackUrl(deps));
    returnUrl.searchParams.set(
      "error_description",
      "Could not start sign-in. Please try again.",
    );
    navigateWebViewToOAuthCompletion(deps, returnUrl.href);
    return;
  }
  if (
    shouldUseEmbeddedOAuthOverlay(
      params.provider,
      deps.services.nativeRuntime.platform,
    )
  ) {
    setOAuthOverlayState(deps, {
      mode: "fallback",
      provider: params.provider,
      callbackUrl: getMobileOAuthCallbackUrl(deps),
      authorizeUrl,
      targetSurface: "main",
      error: null,
    });
    return;
  }
  let capturedDeepLinkUrl: string | null = null;
  const unsubscribe = deps.services.nativeLinking.subscribeToUrls((url) => {
    if (isMatchingOAuthCallbackUrl(url, getMobileOAuthCallbackUrl(deps))) {
      capturedDeepLinkUrl = url;
    }
  });
  // Keep the browser result available if the screen restarts.
  deps.oauth.pendingOAuthFallbackCallback = (async () => {
    try {
      const authSessionResult =
        await deps.services.nativeAuthBrowser.openAuthSession(
          authorizeUrl,
          getMobileOAuthCallbackUrl(deps),
        );
      const resultUrl =
        authSessionResult.status === "success" &&
        typeof authSessionResult.url === "string"
          ? authSessionResult.url
          : null;
      return resultUrl ?? capturedDeepLinkUrl;
    } finally {
      unsubscribe();
      deps.oauth.nativeSignInInFlight = false;
    }
  })();
  return resumePendingOAuthFallback(deps, signal);
};
export async function resumePendingOAuthFallback(
  deps: Pick<WelcomeScreenContext, "services" | "getInputs" | "oauth">,
  signal: AbortSignal,
): Promise<void> {
  const pendingCallback = deps.oauth.pendingOAuthFallbackCallback;
  if (!pendingCallback) return;
  try {
    const callbackUrl = await pendingCallback;
    if (
      signal.aborted ||
      deps.oauth.pendingOAuthFallbackCallback !== pendingCallback
    )
      return;
    if (callbackUrl) navigateWebViewToOAuthCompletion(deps, callbackUrl);
  } catch {
    // A failed browser session leaves the sign-in page open.
  } finally {
    if (
      !signal.aborted &&
      deps.oauth.pendingOAuthFallbackCallback === pendingCallback
    ) {
      deps.oauth.pendingOAuthFallbackCallback = null;
    }
  }
}
