import {
  MOBILE_DASHBOARD_BACK_REQUEST_MESSAGE_TYPE,
  MOBILE_OVERLAY_BACK_REQUEST_MESSAGE_TYPE,
} from "@app/common/features/mobile-browser/mobile-browser-bridge";
import { resolveMobileBackAction } from "./mobile-navigation-stack";
import type { WelcomeScreenDeps } from "./welcome-screen-sessions";
import { getMobileDashboardUrl } from "./native-session-values";
import { dispatchBrowserBridgeMessageToWebView } from "./web-view-surface-scripts";
import { ensureDashboardInMainWebView } from "./main-web-view-navigation";
import { handleChildBackNavigationRequest } from "./child-web-view-page";
import { closeSidebarPanel } from "./sidebar-view";

/** The hardware back button and back requests of the Memex pages. */
export type BackNavigationDeps = WelcomeScreenDeps<
  | "getInputs"
  | "getSignal"
  | "getState"
  | "globalLogic"
  | "registerCleanup"
  | "services"
  | "setState",
  "auth" | "child" | "main" | "runtime" | "save" | "share" | "sidebar"
>;

export const subscribeMobileBackHandler = (
  deps: BackNavigationDeps,
): (() => void) => {
  return deps.base.services.nativeInteraction.subscribeToHardwareBackPress(() =>
    handleHardwareBackPress(deps),
  );
};
/** Closes the visible page's topmost overlay first, then navigates back. */
export const handleHardwareBackPress = (deps: BackNavigationDeps): boolean => {
  if (
    deps.base.getState().childWebViewState &&
    deps.base.getState().sidebarPanel.isOpen
  ) {
    if (
      deps.sidebar.isSidebarViewReady &&
      deps.sidebar.sidebarViewHasOpenOverlay
    ) {
      dispatchBrowserBridgeMessageToWebView(deps.base, "sidebar", {
        type: MOBILE_OVERLAY_BACK_REQUEST_MESSAGE_TYPE,
      });
    } else {
      closeSidebarPanel(deps);
    }
    return true;
  }
  const surface = deps.base.getState().childWebViewState ? "child" : "main";
  const hasOpenOverlay =
    surface === "child"
      ? deps.child.childWebViewHasOpenOverlay
      : deps.main.mainWebViewHasOpenOverlay;
  if (hasOpenOverlay) {
    dispatchBrowserBridgeMessageToWebView(deps.base, surface, {
      type: MOBILE_OVERLAY_BACK_REQUEST_MESSAGE_TYPE,
    });
    return true;
  }
  return handleMobileBackNavigationRequest(deps, {
    consumeUnhandled: false,
  });
};
export const handleMobileBackNavigationRequest = (
  deps: BackNavigationDeps,
  options: { consumeUnhandled?: boolean } = {},
): boolean => {
  if (handleChildBackNavigationRequest(deps)) {
    return true;
  }
  const action = resolveMobileBackAction({
    returnState: deps.main.dashboardReturnState,
    navigationState: deps.main.latestMainNavigationState,
    dashboardUrl: getMobileDashboardUrl(deps.base),
    dashboardCanConsumeBack: deps.main.dashboardCanConsumeBack,
  });
  if (action === "dashboard") {
    dispatchBrowserBridgeMessageToWebView(deps.base, "main", {
      type: MOBILE_DASHBOARD_BACK_REQUEST_MESSAGE_TYPE,
    });
    return true;
  }
  if (action === "go-back") {
    deps.base.getInputs().webViewRef.current?.goBack();
    return true;
  }
  if (action === "open-dashboard") {
    ensureDashboardInMainWebView(deps);
    return true;
  }
  return options.consumeUnhandled !== false;
};
