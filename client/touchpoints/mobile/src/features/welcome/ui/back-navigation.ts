import {
  MOBILE_DASHBOARD_BACK_REQUEST_MESSAGE_TYPE,
  MOBILE_OVERLAY_BACK_REQUEST_MESSAGE_TYPE,
} from "@app/common/features/mobile-browser/mobile-browser-bridge";
import { resolveMobileBackAction } from "./mobile-navigation-stack";
import type { WelcomeScreenContext } from "./welcome-screen-sessions";
import { getMobileDashboardUrl } from "./native-session-values";
import { dispatchBrowserBridgeMessageToWebView } from "./web-view-surface-scripts";
import { ensureDashboardInMainWebView } from "./main-web-view-navigation";
import { handleChildBackNavigationRequest } from "./child-web-view-page";
import { closeSidebarPanel } from "./sidebar-view";

export const subscribeMobileBackHandler = (
  deps: Pick<
    WelcomeScreenContext,
    | "services"
    | "globalLogic"
    | "getInputs"
    | "getState"
    | "setState"
    | "child"
    | "main"
    | "runtime"
    | "save"
    | "sidebar"
  >,
): (() => void) => {
  return deps.services.nativeInteraction.subscribeToHardwareBackPress(() =>
    handleHardwareBackPress(deps),
  );
};
/** Closes the visible page's topmost overlay first, then navigates back. */
const handleHardwareBackPress = (
  deps: Pick<
    WelcomeScreenContext,
    | "services"
    | "globalLogic"
    | "getInputs"
    | "getState"
    | "setState"
    | "child"
    | "main"
    | "runtime"
    | "save"
    | "sidebar"
  >,
): boolean => {
  if (
    deps.getState().childWebViewState &&
    deps.getState().sidebarPanel.isOpen
  ) {
    if (
      deps.sidebar.isSidebarViewReady &&
      deps.sidebar.sidebarViewHasOpenOverlay
    ) {
      dispatchBrowserBridgeMessageToWebView(deps, "sidebar", {
        type: MOBILE_OVERLAY_BACK_REQUEST_MESSAGE_TYPE,
      });
    } else {
      closeSidebarPanel(deps);
    }
    return true;
  }
  const surface = deps.getState().childWebViewState ? "child" : "main";
  const hasOpenOverlay =
    surface === "child"
      ? deps.child.childWebViewHasOpenOverlay
      : deps.main.mainWebViewHasOpenOverlay;
  if (hasOpenOverlay) {
    dispatchBrowserBridgeMessageToWebView(deps, surface, {
      type: MOBILE_OVERLAY_BACK_REQUEST_MESSAGE_TYPE,
    });
    return true;
  }
  return handleMobileBackNavigationRequest(deps, {
    consumeUnhandled: false,
  });
};
export const handleMobileBackNavigationRequest = (
  deps: Pick<
    WelcomeScreenContext,
    | "services"
    | "globalLogic"
    | "getInputs"
    | "getState"
    | "setState"
    | "child"
    | "main"
    | "runtime"
    | "save"
  >,
  options: { consumeUnhandled?: boolean } = {},
): boolean => {
  if (handleChildBackNavigationRequest(deps)) {
    return true;
  }
  const action = resolveMobileBackAction({
    returnState: deps.main.dashboardReturnState,
    navigationState: deps.main.latestMainNavigationState,
    dashboardUrl: getMobileDashboardUrl(deps),
    dashboardCanConsumeBack: deps.main.dashboardCanConsumeBack,
  });
  if (action === "dashboard") {
    dispatchBrowserBridgeMessageToWebView(deps, "main", {
      type: MOBILE_DASHBOARD_BACK_REQUEST_MESSAGE_TYPE,
    });
    return true;
  }
  if (action === "go-back") {
    deps.getInputs().webViewRef.current?.goBack();
    return true;
  }
  if (action === "open-dashboard") {
    ensureDashboardInMainWebView(deps);
    return true;
  }
  return options.consumeUnhandled !== false;
};
