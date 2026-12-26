import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { Effect } from "effect";
import type { ShouldStartLoadRequest } from "react-native-webview/lib/WebViewTypes";
import { OAuthTwoFactorRequired } from "@app/common/features/core/utils/instance/oauth-callback";
import {
  isMatchingOAuthCallbackUrl,
  resolveOAuthCallbackParam,
} from "../utils/auth-callback-routing";
import {
  buildWebOAuthCompletionUrl,
  isNativeOAuthCallbackUrl,
} from "../utils/mobile-auth-urls";
import { isTopFrameNavigation } from "../utils/web-view-urls";
import { nativeOAuthFailure } from "./welcome-screen-helpers";
import type { WelcomeScreenContext } from "./welcome-screen-sessions";
import {
  getMobileAuthUrl,
  getMobileOAuthCallbackUrl,
  getRawOAuthCallbackUrl,
} from "./native-session-values";
import { setOAuthOverlayState } from "./welcome-screen-state-updates";
import { openUrlInMainWebView } from "./main-web-view-navigation";
import {
  completeNativeOAuthSession,
  dispatchOAuthResult,
  navigateWebViewToOAuthCompletion,
} from "./native-oauth-results";

export const syncInitialOAuthCallbackUrl = (
  deps: Pick<WelcomeScreenContext, "services" | "getInputs" | "oauth">,
) => {
  deps.oauth.lastHandledOAuthCallbackUrl = resolveOAuthCallbackParam({
    rawValue: getRawOAuthCallbackUrl(deps),
    expectedCallbackUrl: getMobileOAuthCallbackUrl(deps),
  });
};
export const subscribeIncomingOAuthCallbacks = (
  deps: Pick<
    WelcomeScreenContext,
    | "services"
    | "globalLogic"
    | "getInputs"
    | "getState"
    | "setState"
    | "getSignal"
    | "main"
    | "oauth"
  >,
): (() => void) => {
  const signal = deps.getSignal();
  return deps.services.nativeLinking.subscribeToUrls((url) => {
    if (signal.aborted) return;
    handleIncomingOAuthCallbackUrl(deps, url);
  });
};
export const handleInitialOAuthCallbackParam = (
  deps: Pick<
    WelcomeScreenContext,
    | "services"
    | "globalLogic"
    | "getInputs"
    | "getState"
    | "setState"
    | "getSignal"
    | "main"
    | "oauth"
  >,
) => {
  const callbackUrl = resolveOAuthCallbackParam({
    rawValue: getRawOAuthCallbackUrl(deps),
    expectedCallbackUrl: getMobileOAuthCallbackUrl(deps),
    lastHandledCallbackUrl: deps.oauth.lastHandledOAuthCallbackUrl,
  });
  if (!callbackUrl || deps.getState().currentWebViewUrl == null) {
    return;
  }
  handleIncomingOAuthCallbackUrl(deps, callbackUrl);
};
export const resumeNativeOAuth = async (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "globalLogic" | "getInputs" | "getSignal" | "oauth"
  >,
  pageUrl: string,
) => {
  const page = new URL(pageUrl);
  const authPage = new URL(getMobileAuthUrl(deps));
  if (
    page.origin !== authPage.origin ||
    page.pathname !== authPage.pathname ||
    page.searchParams.get("resumeNativeOAuth") !== "1"
  )
    return;
  const callbackUrl =
    deps.oauth.pendingNativeOAuthResume || getRawOAuthCallbackUrl(deps);
  if (
    !callbackUrl ||
    callbackUrl === deps.oauth.resumedNativeOAuthUrl ||
    !isMatchingOAuthCallbackUrl(callbackUrl, getMobileOAuthCallbackUrl(deps))
  )
    return;
  const callback = new URL(callbackUrl);
  const provider = callback.searchParams.get("memex_native_provider");
  if (
    !callback.searchParams.has("memex_native_oauth") ||
    (provider !== "apple" && provider !== "google" && provider !== "twitter")
  )
    return;
  deps.oauth.pendingNativeOAuthResume = null;
  deps.oauth.resumedNativeOAuthUrl = callbackUrl;
  const result = { requestId: "", provider, resumed: true } as const;
  const signal = deps.getSignal();
  try {
    const session = await completeNativeOAuthSession(deps, callbackUrl);
    if (signal.aborted) return;
    dispatchOAuthResult(deps, { ...result, session });
  } catch (error) {
    if (signal.aborted) return;
    dispatchOAuthResult(deps, {
      ...result,
      ...nativeOAuthFailure(error),
    });
  }
};
const handleOAuthOverlayCallback = (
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
  callbackUrl: string,
) => {
  const overlayState = deps.getState().oauthOverlayState;
  if (!overlayState) {
    return;
  }
  setOAuthOverlayState(deps, null);
  if (overlayState.mode === "bridge" && overlayState.requestId) {
    const signal = deps.getSignal();
    const { requestId, provider, targetSurface } = overlayState;
    const { errorHandling } = deps.services;
    const reportFailure = (error: unknown) => {
      if (!(error instanceof OAuthTwoFactorRequired)) {
        errorHandling.captureError(error, {
          context: "mobile-oauth:overlay-completion",
          errorClass: "yellow",
        });
      }
      return error;
    };
    void runBoundaryEffect(
      Effect.tryPromise({
        try: () => completeNativeOAuthSession(deps, callbackUrl),
        catch: reportFailure,
      }).pipe(
        Effect.flatMap((session) =>
          Effect.try({
            try: () => {
              if (signal.aborted) return;
              dispatchOAuthResult(
                deps,
                { requestId, provider, session },
                targetSurface,
              );
            },
            catch: reportFailure,
          }),
        ),
        Effect.catch((error) =>
          Effect.sync(() => {
            if (signal.aborted) return;
            dispatchOAuthResult(
              deps,
              { requestId, provider, ...nativeOAuthFailure(error) },
              targetSurface,
            );
          }),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            deps.oauth.nativeSignInInFlight = false;
          }),
        ),
      ),
    );
    return;
  }
  deps.oauth.nativeSignInInFlight = false;
  navigateWebViewToOAuthCompletion(deps, callbackUrl);
};
const handlePendingExternalOAuthCallback = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "globalLogic" | "getInputs" | "getSignal" | "oauth"
  >,
  callbackUrl: string,
): boolean => {
  const pendingOAuth = deps.oauth.pendingExternalOAuth;
  if (!pendingOAuth) {
    return false;
  }
  deps.oauth.pendingExternalOAuth = null;
  deps.oauth.nativeSignInInFlight = false;
  if (pendingOAuth.mode === "bridge" && pendingOAuth.requestId) {
    const signal = deps.getSignal();
    void completeNativeOAuthSession(deps, callbackUrl)
      .then((session) => {
        if (signal.aborted) return;
        dispatchOAuthResult(deps, {
          requestId: pendingOAuth.requestId!,
          provider: pendingOAuth.provider,
          session,
        });
      })
      .catch((error) => {
        if (signal.aborted) return;
        dispatchOAuthResult(deps, {
          requestId: pendingOAuth.requestId!,
          provider: pendingOAuth.provider,
          ...nativeOAuthFailure(error),
        });
      });
    return true;
  }
  navigateWebViewToOAuthCompletion(deps, callbackUrl);
  return true;
};
const handleIncomingOAuthCallbackUrl = (
  deps: Pick<
    WelcomeScreenContext,
    | "services"
    | "globalLogic"
    | "getInputs"
    | "getState"
    | "setState"
    | "getSignal"
    | "main"
    | "oauth"
  >,
  callbackUrl: string,
): boolean => {
  if (
    !isMatchingOAuthCallbackUrl(callbackUrl, getMobileOAuthCallbackUrl(deps))
  ) {
    return false;
  }
  if (deps.oauth.lastHandledOAuthCallbackUrl === callbackUrl) {
    return true;
  }
  deps.oauth.lastHandledOAuthCallbackUrl = callbackUrl;
  // Every sign-in the app starts names its pending request in the
  // callback, which native checks before it accepts a session. Anyone
  // can open any other callback, so it never reaches a Memex page.
  if (!isNativeOAuthCallbackUrl(callbackUrl)) {
    return true;
  }
  if (handlePendingExternalOAuthCallback(deps, callbackUrl)) {
    return true;
  }
  if (deps.getState().oauthOverlayState) {
    handleOAuthOverlayCallback(deps, callbackUrl);
    return true;
  }
  if (new URL(callbackUrl).searchParams.has("memex_native_oauth")) {
    if (deps.oauth.nativeSignInInFlight) return true;
    deps.oauth.pendingNativeOAuthResume = callbackUrl;
  }
  if (!deps.getState().isWebViewLoaded) {
    openUrlInMainWebView(
      deps,
      buildWebOAuthCompletionUrl({
        callbackUrl,
        mobileOAuthCallbackUrl: getMobileOAuthCallbackUrl(deps),
        mobileAuthUrl: getMobileAuthUrl(deps),
        mobilePlatform: deps.services.nativeRuntime.platform,
      }),
    );
    return true;
  }
  navigateWebViewToOAuthCompletion(deps, callbackUrl);
  return true;
};
export const handleOAuthOverlayShouldStartLoad = (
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
  request: ShouldStartLoadRequest,
) => {
  const callbackUrl = deps.getState().oauthOverlayState?.callbackUrl;
  if (
    callbackUrl &&
    isTopFrameNavigation(request) &&
    isMatchingOAuthCallbackUrl(request.url, callbackUrl)
  ) {
    handleOAuthOverlayCallback(deps, request.url);
    return false;
  }
  return true;
};
