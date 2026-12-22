import type { ShouldStartLoadRequest } from "react-native-webview/lib/WebViewTypes";
import { OAuthTwoFactorRequired } from "@app/common/features/auth";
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
import type { WelcomeScreenDeps } from "./welcome-screen-sessions";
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

/** OAuth callback URLs that reach the app, and the resume of a native sign-in. */
export type NativeOAuthCallbackDeps = WelcomeScreenDeps<
  | "getInputs"
  | "getSignal"
  | "getState"
  | "globalLogic"
  | "services"
  | "setState",
  "main" | "oauth"
>;

export const syncInitialOAuthCallbackUrl = (deps: NativeOAuthCallbackDeps) => {
  deps.oauth.lastHandledOAuthCallbackUrl = resolveOAuthCallbackParam({
    rawValue: getRawOAuthCallbackUrl(deps.base),
    expectedCallbackUrl: getMobileOAuthCallbackUrl(deps.base),
  });
};
export const subscribeIncomingOAuthCallbacks = (
  deps: NativeOAuthCallbackDeps,
): (() => void) => {
  return deps.base.services.nativeLinking.subscribeToUrls((url) => {
    handleIncomingOAuthCallbackUrl(deps, url);
  });
};
export const handleInitialOAuthCallbackParam = (
  deps: NativeOAuthCallbackDeps,
) => {
  const callbackUrl = resolveOAuthCallbackParam({
    rawValue: getRawOAuthCallbackUrl(deps.base),
    expectedCallbackUrl: getMobileOAuthCallbackUrl(deps.base),
    lastHandledCallbackUrl: deps.oauth.lastHandledOAuthCallbackUrl,
  });
  if (!callbackUrl || deps.base.getState().currentWebViewUrl == null) {
    return;
  }
  handleIncomingOAuthCallbackUrl(deps, callbackUrl);
};
export const resumeNativeOAuth = async (
  deps: NativeOAuthCallbackDeps,
  pageUrl: string,
) => {
  const page = new URL(pageUrl);
  const authPage = new URL(getMobileAuthUrl(deps.base));
  if (
    page.origin !== authPage.origin ||
    page.pathname !== authPage.pathname ||
    page.searchParams.get("resumeNativeOAuth") !== "1"
  )
    return;
  const callbackUrl =
    deps.oauth.pendingNativeOAuthResume || getRawOAuthCallbackUrl(deps.base);
  if (
    !callbackUrl ||
    callbackUrl === deps.oauth.resumedNativeOAuthUrl ||
    !isMatchingOAuthCallbackUrl(
      callbackUrl,
      getMobileOAuthCallbackUrl(deps.base),
    )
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
  const signal = deps.base.getSignal();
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
export const handleOAuthOverlayCallback = (
  deps: NativeOAuthCallbackDeps,
  callbackUrl: string,
) => {
  const overlayState = deps.base.getState().oauthOverlayState;
  if (!overlayState) {
    return;
  }
  setOAuthOverlayState(deps.base, null);
  if (overlayState.mode === "bridge" && overlayState.requestId) {
    const signal = deps.base.getSignal();
    void completeNativeOAuthSession(deps, callbackUrl)
      .then((session) => {
        if (signal.aborted) return;
        dispatchOAuthResult(
          deps,
          {
            requestId: overlayState.requestId!,
            provider: overlayState.provider,
            session,
          },
          overlayState.targetSurface,
        );
      })
      .catch((error) => {
        if (!(error instanceof OAuthTwoFactorRequired)) {
          deps.base.services.errorHandling.captureError(error, {
            context: "mobile-oauth:overlay-completion",
            errorClass: "yellow",
          });
        }
        if (signal.aborted) return;
        dispatchOAuthResult(
          deps,
          {
            requestId: overlayState.requestId!,
            provider: overlayState.provider,
            ...nativeOAuthFailure(error),
          },
          overlayState.targetSurface,
        );
      })
      .finally(() => {
        deps.oauth.nativeSignInInFlight = false;
      });
    return;
  }
  deps.oauth.nativeSignInInFlight = false;
  navigateWebViewToOAuthCompletion(deps, callbackUrl);
};
export const handlePendingExternalOAuthCallback = (
  deps: NativeOAuthCallbackDeps,
  callbackUrl: string,
): boolean => {
  const pendingOAuth = deps.oauth.pendingExternalOAuth;
  if (!pendingOAuth) {
    return false;
  }
  deps.oauth.pendingExternalOAuth = null;
  deps.oauth.nativeSignInInFlight = false;
  if (pendingOAuth.mode === "bridge" && pendingOAuth.requestId) {
    const signal = deps.base.getSignal();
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
export const handleIncomingOAuthCallbackUrl = (
  deps: NativeOAuthCallbackDeps,
  callbackUrl: string,
): boolean => {
  if (
    !isMatchingOAuthCallbackUrl(
      callbackUrl,
      getMobileOAuthCallbackUrl(deps.base),
    )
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
  if (deps.base.getState().oauthOverlayState) {
    handleOAuthOverlayCallback(deps, callbackUrl);
    return true;
  }
  if (new URL(callbackUrl).searchParams.has("memex_native_oauth")) {
    if (deps.oauth.nativeSignInInFlight) return true;
    deps.oauth.pendingNativeOAuthResume = callbackUrl;
  }
  if (!deps.base.getState().isWebViewLoaded) {
    openUrlInMainWebView(
      deps,
      buildWebOAuthCompletionUrl({
        callbackUrl,
        mobileOAuthCallbackUrl: getMobileOAuthCallbackUrl(deps.base),
        mobileAuthUrl: getMobileAuthUrl(deps.base),
        mobilePlatform: deps.base.services.nativeRuntime.platform,
      }),
    );
    return true;
  }
  navigateWebViewToOAuthCompletion(deps, callbackUrl);
  return true;
};
export const handleOAuthOverlayShouldStartLoad = (
  deps: NativeOAuthCallbackDeps,
  request: ShouldStartLoadRequest,
) => {
  const callbackUrl = deps.base.getState().oauthOverlayState?.callbackUrl;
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
