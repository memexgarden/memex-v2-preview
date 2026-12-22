import {
  resolveWelcomeScreenShareLaunch,
  getWelcomeScreenInitialWebViewUrl,
} from "./welcome-screen-launch";
import type { WelcomeScreenContext } from "./welcome-screen-sessions";
import {
  getEffectiveNativeAuthSession,
  getRawOAuthCallbackUrl,
} from "./native-session-values";

export const logInitialLaunchDiagnostic = (
  deps: Pick<WelcomeScreenContext, "services" | "getInputs" | "share">,
) => {
  if (
    !deps.services.nativeRuntime.isDevelopment ||
    getRawOAuthCallbackUrl(deps)
  ) {
    return;
  }

  console.warn("[mobile-launch-diagnostic]", {
    currentAppUrl: deps.getInputs().currentAppUrl,
    routeDataUrl: initialRouteParamUrl(deps),
    hasShareIntent: deps.getInputs().hasShareIntent,
    initialSharedUrl: initialSharedUrl(deps),
    initialWebViewUrl: initialWebViewUrl(deps),
    initialChildWebViewUrl: initialNativeShareSaveUrl(deps),
  });
};
export function shareLaunchState(
  deps: Pick<WelcomeScreenContext, "services" | "getInputs" | "share">,
) {
  return resolveWelcomeScreenShareLaunch(
    deps.getInputs(),
    deps.services.nativeRuntime.shareExtensionKey,
    deps.share.hasResolvedInitialShareIntent,
  );
}
function initialRouteParamUrl(
  deps: Pick<WelcomeScreenContext, "services" | "getInputs" | "share">,
) {
  return shareLaunchState(deps).initialRouteParamUrl;
}
export function shouldWaitForInitialShareIntent(
  deps: Pick<WelcomeScreenContext, "services" | "getInputs" | "share">,
) {
  return shareLaunchState(deps).shouldWaitForInitialShareIntent;
}
export function initialSharedUrl(
  deps: Pick<WelcomeScreenContext, "services" | "getInputs" | "share">,
) {
  return shareLaunchState(deps).initialSharedUrl;
}
export function hasDashboardFileShareIntent(
  deps: Pick<WelcomeScreenContext, "services" | "getInputs" | "share">,
) {
  return shareLaunchState(deps).hasDashboardFileShareIntent;
}
export function initialNativeShareSaveUrl(
  deps: Pick<WelcomeScreenContext, "services" | "getInputs" | "share">,
) {
  return shareLaunchState(deps).initialNativeShareSaveUrl;
}
export function initialNativeShareShouldSkipPageTools(
  deps: Pick<WelcomeScreenContext, "services" | "getInputs" | "share">,
) {
  return shareLaunchState(deps).initialNativeShareShouldSkipPageTools;
}
export function initialWebViewUrl(
  deps: Pick<WelcomeScreenContext, "services" | "getInputs" | "share">,
) {
  return getWelcomeScreenInitialWebViewUrl(
    deps.services,
    deps.getInputs(),
    shareLaunchState(deps),
  );
}
export const shouldLoadInitialMainWebView = (
  deps: Pick<WelcomeScreenContext, "services" | "globalLogic" | "getInputs">,
) => {
  return (
    getRawOAuthCallbackUrl(deps) != null ||
    getEffectiveNativeAuthSession(deps) != null
  );
};
