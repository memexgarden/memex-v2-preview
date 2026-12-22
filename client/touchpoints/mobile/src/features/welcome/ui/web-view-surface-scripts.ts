import type { OperationBase } from "./welcome-screen-sessions";
import { getMobileDashboardUrl } from "./native-session-values";
import { createMobileShellColorThemeSyncMessage } from "@app/common/features/mobile-browser/mobile-browser-bridge";
import {
  buildMobileNativeBridgeDispatchScript,
  buildMobileShellColorThemeSyncDispatchScript,
  type MobileNativeDispatchMessage,
} from "../utils/native-dispatch-scripts";
import {
  buildNativeSafeAreaInsetScript,
  buildMobileWebViewLoadingOverlayRemovalScript,
  buildOriginGuardedScript,
} from "../utils/web-view-injected-scripts";
import { MobileBrowserWebViewSurface } from "../utils/web-view-state-types";
export const removeChildWebViewLoadingOverlay = (
  base: OperationBase<"getInputs">,
) => {
  base
    .getInputs()
    .childWebViewRef.current?.injectJavaScript(
      buildMobileWebViewLoadingOverlayRemovalScript(),
    );
};
export const injectJavaScriptIntoWebViewSurface = (
  base: OperationBase<"getInputs">,
  target: MobileBrowserWebViewSurface,
  script: string,
) => {
  const targetWebView =
    target === "child"
      ? base.getInputs().childWebViewRef.current
      : target === "auth"
        ? base.getInputs().authWebViewRef.current
        : target === "sidebar"
          ? base.getInputs().sidebarWebViewRef.current
          : target === "bridge"
            ? null
            : base.getInputs().webViewRef.current;
  targetWebView?.injectJavaScript(script);
};
/** Memex pages in the main and sidebar web views lift their bottom bars above the Android navigation bar. */
export const syncNativeSafeAreaInsetToWebViews = (
  base: OperationBase<"getInputs" | "services">,
) => {
  const script = buildOriginGuardedScript(
    new URL(getMobileDashboardUrl(base)).origin,
    buildNativeSafeAreaInsetScript(base.getInputs().nativeBottomSafeAreaInset),
  );
  base.getInputs().webViewRef.current?.injectJavaScript(script);
  base.getInputs().sidebarWebViewRef.current?.injectJavaScript(script);
};
export const syncShellThemeToWebViews = (base: OperationBase<"getInputs">) => {
  if (base.getInputs().globalState.colorThemePreference !== "system") {
    return;
  }

  const script = buildMobileShellColorThemeSyncDispatchScript(
    createMobileShellColorThemeSyncMessage(
      base.getInputs().globalState.colorTheme,
    ),
  );
  base.getInputs().webViewRef.current?.injectJavaScript(script);
  base.getInputs().childWebViewRef.current?.injectJavaScript(script);
  base.getInputs().sidebarWebViewRef.current?.injectJavaScript(script);
};
export const dispatchBrowserBridgeMessageToWebView = (
  base: OperationBase<"getInputs">,
  target: MobileBrowserWebViewSurface,
  message: MobileNativeDispatchMessage,
) => {
  injectJavaScriptIntoWebViewSurface(
    base,
    target,
    buildMobileNativeBridgeDispatchScript(message),
  );
};
