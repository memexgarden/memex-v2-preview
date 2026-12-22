import type { HostEnvironment } from "@app/common/features/ui-environment/utils/host-environment";
import {
  isTabletSizedViewport,
  type NativeMobileDeviceType,
} from "@app/common/features/ui-environment/utils/viewport-size";
import { extractOAuthCallbackUrl } from "../utils/auth-callback-routing";
import { doesAuthSessionMatchApiUrl } from "../utils/mobile-auth-urls";
import { getFirstParamValue } from "../utils/web-view-urls";
import { getWelcomeScreenWebViewUrl } from "./welcome-screen-launch";
import type {
  WelcomeScreenLogicProps,
  WelcomeScreenState,
} from "./welcome-screen-state";
import type { WelcomeScreenContext } from "./welcome-screen-sessions";

export const getMobileOAuthCallbackUrl = (
  deps: Pick<WelcomeScreenContext, "services">,
) => deps.services.nativeRuntime.getMobileOAuthCallbackUrl();
export const isIosPlatform = (deps: Pick<WelcomeScreenContext, "services">) =>
  deps.services.nativeRuntime.platform === "ios";
export const isNativeDesktop = (deps: Pick<WelcomeScreenContext, "services">) =>
  deps.services.nativeHostEnvironment.isNativeDesktopHost();
const isNativeTablet = (
  deps: Pick<WelcomeScreenContext, "services">,
  windowDimensions: WelcomeScreenLogicProps["windowDimensions"],
) => {
  return isIosPlatform(deps)
    ? deps.services.nativeHostEnvironment.isNativeTabletHost()
    : isTabletSizedViewport({
        viewportWidth: windowDimensions.width,
        viewportHeight: windowDimensions.height,
      });
};
export function getHostEnvironment(
  deps: Pick<WelcomeScreenContext, "services">,
  windowDimensions: WelcomeScreenLogicProps["windowDimensions"],
): HostEnvironment {
  const deviceType: NativeMobileDeviceType = isNativeDesktop(deps)
    ? "desktop"
    : isNativeTablet(deps, windowDimensions)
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
      nativeKeyboardAvoidance: deps.services.nativeRuntime.platform === "ios",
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
export const getMobileDashboardUrl = (
  deps: Pick<WelcomeScreenContext, "services">,
) => getWelcomeScreenWebViewUrl(deps.services, "/dashboard");
export const getMobileAuthUrl = (
  deps: Pick<WelcomeScreenContext, "services">,
) => getWelcomeScreenWebViewUrl(deps.services, "/auth");
const getDirectOAuthCallbackUrl = (
  deps: Pick<WelcomeScreenContext, "getInputs">,
) => {
  const currentAppUrl = deps.getInputs().currentAppUrl;
  return currentAppUrl ? extractOAuthCallbackUrl(currentAppUrl) : null;
};
export const getRawOAuthCallbackUrl = (
  deps: Pick<WelcomeScreenContext, "getInputs">,
) => {
  return (
    getFirstParamValue(deps.getInputs().searchParams.oauthCallbackUrl) ??
    getDirectOAuthCallbackUrl(deps) ??
    undefined
  );
};
export function getMobileContentScriptRuntimeVersion(
  deps: Pick<WelcomeScreenContext, "services">,
  state: Readonly<WelcomeScreenState>,
): string | undefined {
  return deps.services.nativeRuntime.isDevelopment &&
    state.mobileContentScriptSource
    ? `dev-source:${state.mobileContentScriptSourceKey}`
    : (state.mobileContentScriptManifestRuntimeVersion ?? undefined);
}
export const getNativeAuthSession = (
  deps: Pick<WelcomeScreenContext, "globalLogic">,
) => deps.globalLogic.plugins.auth.state.currentAuthSession;
export const getNativeApiUrl = (deps: Pick<WelcomeScreenContext, "services">) =>
  deps.services.nativeRuntime.getNativeMobileApiUrl();
export const getNativeFunctionsUrl = (
  deps: Pick<WelcomeScreenContext, "services">,
) => deps.services.nativeRuntime.getNativeMobileFunctionsUrl();
export const getNativePublishableKey = (
  deps: Pick<WelcomeScreenContext, "services">,
) => deps.services.nativeRuntime.getNativeMobilePublishableKey();
export const doesNativeAuthSessionMatchApiUrl = (
  deps: Pick<WelcomeScreenContext, "services" | "globalLogic">,
) => {
  return doesAuthSessionMatchApiUrl(
    getNativeAuthSession(deps),
    getNativeApiUrl(deps),
  );
};
export const getEffectiveNativeAuthSession = (
  deps: Pick<WelcomeScreenContext, "services" | "globalLogic">,
) => {
  return doesNativeAuthSessionMatchApiUrl(deps)
    ? getNativeAuthSession(deps)
    : null;
};
