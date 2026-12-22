import {
  resolveWelcomeScreenShareLaunch,
  getWelcomeScreenInitialWebViewUrl,
} from "./welcome-screen-launch";
import type { WelcomeScreenDeps } from "./welcome-screen-sessions";
import {
  getEffectiveNativeAuthSession,
  getRawOAuthCallbackUrl,
} from "./native-session-values";

/** Launch values of the screen, read from the share intent and route inputs. */
export type ShareLaunchDeps = WelcomeScreenDeps<
  "getInputs" | "globalLogic" | "services",
  "share"
>;

export const logInitialLaunchDiagnostic = (deps: ShareLaunchDeps) => {
  if (
    !deps.base.services.nativeRuntime.isDevelopment ||
    getRawOAuthCallbackUrl(deps.base)
  ) {
    return;
  }

  console.warn("[mobile-launch-diagnostic]", {
    currentAppUrl: deps.base.getInputs().currentAppUrl,
    routeDataUrl: initialRouteParamUrl(deps),
    hasShareIntent: deps.base.getInputs().hasShareIntent,
    initialSharedUrl: initialSharedUrl(deps),
    initialWebViewUrl: initialWebViewUrl(deps),
    initialChildWebViewUrl: initialNativeShareSaveUrl(deps),
  });
};
export function shareLaunchState(deps: ShareLaunchDeps) {
  return resolveWelcomeScreenShareLaunch(
    deps.base.getInputs(),
    deps.base.services.nativeRuntime.shareExtensionKey,
    deps.share.hasResolvedInitialShareIntent,
  );
}
export function initialRouteParamUrl(deps: ShareLaunchDeps) {
  return shareLaunchState(deps).initialRouteParamUrl;
}
export function shouldWaitForInitialShareIntent(deps: ShareLaunchDeps) {
  return shareLaunchState(deps).shouldWaitForInitialShareIntent;
}
export function initialSharedUrl(deps: ShareLaunchDeps) {
  return shareLaunchState(deps).initialSharedUrl;
}
export function hasDashboardFileShareIntent(deps: ShareLaunchDeps) {
  return shareLaunchState(deps).hasDashboardFileShareIntent;
}
export function initialNativeShareSaveUrl(deps: ShareLaunchDeps) {
  return shareLaunchState(deps).initialNativeShareSaveUrl;
}
export function initialNativeShareShouldSkipPageTools(deps: ShareLaunchDeps) {
  return shareLaunchState(deps).initialNativeShareShouldSkipPageTools;
}
export function initialWebViewUrl(deps: ShareLaunchDeps) {
  return getWelcomeScreenInitialWebViewUrl(
    deps.base.services,
    deps.base.getInputs(),
    shareLaunchState(deps),
  );
}
export const shouldLoadInitialMainWebView = (deps: ShareLaunchDeps) => {
  return (
    getRawOAuthCallbackUrl(deps.base) != null ||
    getEffectiveNativeAuthSession(deps.base) != null
  );
};
