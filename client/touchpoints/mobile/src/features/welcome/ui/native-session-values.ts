import type { HostEnvironment } from "@app/common/features/ui-environment/host-environment";
import {
  isTabletSizedViewport,
  type NativeMobileDeviceType,
} from "@app/common/features/ui-environment/viewport-size";
import { extractOAuthCallbackUrl } from "../utils/auth-callback-routing";
import {
  doesAuthSessionMatchApiUrl,
  getFirstParamValue,
} from "../utils/screen-helpers";
import { getWelcomeScreenWebViewUrl } from "./welcome-screen-launch";
import type {
  WelcomeScreenLogicProps,
  WelcomeScreenOperationBase,
  WelcomeScreenState,
} from "./welcome-screen-state";

export const getMobileOAuthCallbackUrl = (base: WelcomeScreenOperationBase) =>
  base.services.nativeRuntime.getMobileOAuthCallbackUrl();
export const isIosPlatform = (base: WelcomeScreenOperationBase) =>
  base.services.nativeRuntime.platform === "ios";
export const isNativeDesktop = (base: WelcomeScreenOperationBase) =>
  base.services.nativeHostEnvironment.isNativeDesktopHost();
const isNativeTablet = (
  base: WelcomeScreenOperationBase,
  windowDimensions: WelcomeScreenLogicProps["windowDimensions"],
) => {
  return isIosPlatform(base)
    ? base.services.nativeHostEnvironment.isNativeTabletHost()
    : isTabletSizedViewport({
        viewportWidth: windowDimensions.width,
        viewportHeight: windowDimensions.height,
      });
};
export function getHostEnvironment(
  base: WelcomeScreenOperationBase,
  windowDimensions: WelcomeScreenLogicProps["windowDimensions"],
): HostEnvironment {
  const deviceType: NativeMobileDeviceType = isNativeDesktop(base)
    ? "desktop"
    : isNativeTablet(base, windowDimensions)
      ? "tablet"
      : "phone";
  return {
    presentation: deviceType === "desktop" ? "web" : "touch",
    deviceType,
    capabilities: {
      nativeShell: true,
      nativeOAuth: true,
      nativePurchases: deviceType !== "desktop",
      nativeRestorePurchases: deviceType !== "desktop",
      nativeShare: true,
      nativeBrowser: true,
      nativeKeyboardAvoidance: base.services.nativeRuntime.platform === "ios",
    },
  };
}
/** Only Memex's own pages (main and auth web views) learn the instance and may switch it; the child web view shows other sites. */
export function getMainHostEnvironment(
  hostEnvironment: HostEnvironment,
  instance: HostEnvironment["instance"],
): HostEnvironment {
  if (!instance) {
    return hostEnvironment;
  }
  return {
    ...hostEnvironment,
    capabilities: {
      ...hostEnvironment.capabilities,
      nativeInstanceSelection: true,
    },
    instance,
  };
}
export const getMobileDashboardUrl = (base: WelcomeScreenOperationBase) =>
  getWelcomeScreenWebViewUrl(base.services, "/dashboard");
export const getMobileAuthUrl = (base: WelcomeScreenOperationBase) =>
  getWelcomeScreenWebViewUrl(base.services, "/auth");
const getDirectOAuthCallbackUrl = (base: WelcomeScreenOperationBase) => {
  const currentAppUrl = base.getInputs().currentAppUrl;
  return currentAppUrl ? extractOAuthCallbackUrl(currentAppUrl) : null;
};
export const getRawOAuthCallbackUrl = (base: WelcomeScreenOperationBase) => {
  return (
    getFirstParamValue(base.getInputs().searchParams.oauthCallbackUrl) ??
    getDirectOAuthCallbackUrl(base) ??
    undefined
  );
};
export function getMobileContentScriptRuntimeVersion(
  base: WelcomeScreenOperationBase,
  state: Readonly<WelcomeScreenState>,
): string | undefined {
  return base.services.nativeRuntime.isDevelopment &&
    state.mobileContentScriptSource
    ? `dev-source:${state.mobileContentScriptSourceKey}`
    : (state.mobileContentScriptManifestRuntimeVersion ?? undefined);
}
export const getNativeAuthSession = (base: WelcomeScreenOperationBase) =>
  base.globalLogic.plugins.auth.state.currentAuthSession;
export const getNativeApiUrl = (base: WelcomeScreenOperationBase) =>
  base.services.nativeRuntime.getNativeMobileApiUrl();
export const getNativeFunctionsUrl = (base: WelcomeScreenOperationBase) =>
  base.services.nativeRuntime.getNativeMobileFunctionsUrl();
export const getNativePublishableKey = (base: WelcomeScreenOperationBase) =>
  base.services.nativeRuntime.getNativeMobilePublishableKey();
export const doesNativeAuthSessionMatchApiUrl = (
  base: WelcomeScreenOperationBase,
) => {
  return doesAuthSessionMatchApiUrl(
    getNativeAuthSession(base),
    getNativeApiUrl(base),
  );
};
export const getEffectiveNativeAuthSession = (
  base: WelcomeScreenOperationBase,
) => {
  return doesNativeAuthSessionMatchApiUrl(base)
    ? getNativeAuthSession(base)
    : null;
};
