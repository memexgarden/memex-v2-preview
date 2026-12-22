import type { ShouldStartLoadRequest } from "react-native-webview/lib/WebViewTypes";
import {
  getSupportedMobileOAuthProviderForUrl,
  shouldBlockMobileWebViewExternalAppNavigation,
} from "./mobile-webview-bridge";
import {
  isHttpUrl,
  isInternalWebViewUrl,
  isSameOriginAsDashboard,
  isTopFrameNavigation,
} from "../utils/web-view-urls";
import { MobileBrowserWebViewSurface } from "../utils/web-view-state-types";
import type { WelcomeScreenDeps } from "./welcome-screen-sessions";
import { getMobileDashboardUrl } from "./native-session-values";
import { requestAuthFromWebViewSurface } from "./auth-prompt";
import { isAuthSessionNavigation } from "./auth-web-view-events";

/** Load requests of the main web view and the sign-in view. */
export type WebViewLoadRequestDeps = WelcomeScreenDeps<
  | "getInputs"
  | "getSignal"
  | "getState"
  | "globalLogic"
  | "registerCleanup"
  | "services"
  | "setState",
  | "auth"
  | "child"
  | "main"
  | "nativeBridge"
  | "oauth"
  | "runtime"
  | "save"
  | "share"
>;

export const handleShouldStartLoadForSurface = (
  deps: WebViewLoadRequestDeps,
  request: ShouldStartLoadRequest,
  surface: Exclude<MobileBrowserWebViewSurface, "auth" | "bridge">,
) => {
  const isTopFrame = isTopFrameNavigation(request);
  // A website's own sign-in in the website view stays the website's.
  const oauthProvider =
    isTopFrame && surface === "main"
      ? getSupportedMobileOAuthProviderForUrl(request.url)
      : null;
  if (oauthProvider) {
    requestAuthFromWebViewSurface(
      deps,
      `${surface}-webview-oauth-navigation`,
      surface,
    );
    return false;
  }
  if (shouldBlockMobileWebViewExternalAppNavigation(request.url)) {
    return false;
  }
  if (isAuthSessionNavigation(deps, request.url)) {
    return false;
  }
  if (
    isHttpUrl(request.url) ||
    isSameOriginAsDashboard(request.url, getMobileDashboardUrl(deps.base)) ||
    (isInternalWebViewUrl(request.url) && !isTopFrame) ||
    !isTopFrame
  ) {
    return true;
  }
  return false;
};
export const handleShouldStartLoad = (
  deps: WebViewLoadRequestDeps,
  request: ShouldStartLoadRequest,
) => {
  return handleShouldStartLoadForSurface(deps, request, "main");
};
