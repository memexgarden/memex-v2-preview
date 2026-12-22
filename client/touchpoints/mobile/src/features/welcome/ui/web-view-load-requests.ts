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
import type { WelcomeScreenContext } from "./welcome-screen-sessions";
import { getMobileDashboardUrl } from "./native-session-values";
import { requestAuthFromWebViewSurface } from "./auth-prompt";
import { isAuthSessionNavigation } from "./auth-web-view-events";

export const handleShouldStartLoadForSurface = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "globalLogic" | "getState" | "setState" | "auth"
  >,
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
    isSameOriginAsDashboard(request.url, getMobileDashboardUrl(deps)) ||
    (isInternalWebViewUrl(request.url) && !isTopFrame) ||
    !isTopFrame
  ) {
    return true;
  }
  return false;
};
export const handleShouldStartLoad = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "globalLogic" | "getState" | "setState" | "auth"
  >,
  request: ShouldStartLoadRequest,
) => {
  return handleShouldStartLoadForSurface(deps, request, "main");
};
