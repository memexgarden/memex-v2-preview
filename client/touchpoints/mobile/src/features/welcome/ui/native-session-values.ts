import type { HostEnvironment } from "@app/common/features/ui-environment/host-environment";
import {
  isTabletSizedViewport,
  type NativeMobileDeviceType,
} from "@app/common/features/ui-environment/viewport-size";
import { extractOAuthCallbackUrl } from "../utils/auth-callback-routing";
import { doesAuthSessionMatchApiUrl } from "../utils/mobile-auth-urls";
import { getFirstParamValue } from "../utils/web-view-urls";
import { getWelcomeScreenWebViewUrl } from "./welcome-screen-launch";
import type {
  WelcomeScreenLogicProps,
  WelcomeScreenState,
} from "./welcome-screen-state";
import type { OperationBase } from "./welcome-screen-sessions";

export const getMobileOAuthCallbackUrl = (base: OperationBase<"services">) =>
  base.services.nativeRuntime.getMobileOAuthCallbackUrl();
export const isIosPlatform = (base: OperationBase<"services">) =>
  base.services.nativeRuntime.platform === "ios";
export const isNativeDesktop = (base: OperationBase<"services">) =>
  base.services.nativeHostEnvironment.isNativeDesktopHost();
const isNativeTablet = (
  base: OperationBase<"services">,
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
  base: OperationBase<"services">,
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
export const getMobileDashboardUrl = (base: OperationBase<"services">) =>
  getWelcomeScreenWebViewUrl(base.services, "/dashboard");
export const getMobileAuthUrl = (base: OperationBase<"services">) =>
  getWelcomeScreenWebViewUrl(base.services, "/auth");
const getDirectOAuthCallbackUrl = (base: OperationBase<"getInputs">) => {
  const currentAppUrl = base.getInputs().currentAppUrl;
  return currentAppUrl ? extractOAuthCallbackUrl(currentAppUrl) : null;
};
export const getRawOAuthCallbackUrl = (base: OperationBase<"getInputs">) => {
  return (
    getFirstParamValue(base.getInputs().searchParams.oauthCallbackUrl) ??
    getDirectOAuthCallbackUrl(base) ??
    undefined
  );
};
export function getMobileContentScriptRuntimeVersion(
  base: OperationBase<"services">,
  state: Readonly<WelcomeScreenState>,
): string | undefined {
  return base.services.nativeRuntime.isDevelopment &&
    state.mobileContentScriptSource
    ? `dev-source:${state.mobileContentScriptSourceKey}`
    : (state.mobileContentScriptManifestRuntimeVersion ?? undefined);
}
export const getNativeAuthSession = (base: OperationBase<"globalLogic">) =>
  base.globalLogic.plugins.auth.state.currentAuthSession;
export const getNativeApiUrl = (base: OperationBase<"services">) =>
  base.services.nativeRuntime.getNativeMobileApiUrl();
export const getNativeFunctionsUrl = (base: OperationBase<"services">) =>
  base.services.nativeRuntime.getNativeMobileFunctionsUrl();
export const getNativePublishableKey = (base: OperationBase<"services">) =>
  base.services.nativeRuntime.getNativeMobilePublishableKey();
export const doesNativeAuthSessionMatchApiUrl = (
  base: OperationBase<"globalLogic" | "services">,
) => {
  return doesAuthSessionMatchApiUrl(
    getNativeAuthSession(base),
    getNativeApiUrl(base),
  );
};
export const getEffectiveNativeAuthSession = (
  base: OperationBase<"globalLogic" | "services">,
) => {
  return doesNativeAuthSessionMatchApiUrl(base)
    ? getNativeAuthSession(base)
    : null;
};
