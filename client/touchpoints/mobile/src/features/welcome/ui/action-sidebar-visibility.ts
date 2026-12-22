// @imports
import type { WelcomeScreenDeps } from "./welcome-screen-sessions";
import { setMobileActionSidebarVisible } from "./welcome-screen-state-updates";

/** The stored visibility of the mobile action sidebar. */
export type ActionSidebarVisibilityDeps = WelcomeScreenDeps<
  "getInputs" | "getState" | "services" | "setState",
  "sidebar"
>;

export const loadMobileActionSidebarVisibility = (
  deps: ActionSidebarVisibilityDeps,
): (() => void) => {
  const signal = deps.sidebar.sidebarVisibilityRequest.start();
  deps.base.setState({
    loadSidebarVisibilityState: "running",
    loadSidebarVisibilityError: null,
  });
  deps.base
    .getInputs()
    .background.welcome.getMobileActionSidebarVisibility()
    .then((isVisible) => {
      if (signal.aborted) {
        return;
      }
      if (isVisible != null) {
        setMobileActionSidebarVisible(deps.base, isVisible);
      }
      deps.base.setState({ loadSidebarVisibilityState: "success" });
    })
    .catch((error) => {
      if (signal.aborted) return;
      deps.base.services.errorHandling.captureError(error, {
        context: "Failed to load mobile action sidebar visibility",
        errorClass: "yellow",
      });
      deps.base.setState({
        loadSidebarVisibilityState: "error",
        loadSidebarVisibilityError:
          error instanceof Error ? error.message : String(error),
      });
    });
  return () => {
    deps.sidebar.sidebarVisibilityRequest.cancel();
  };
};
export const updateMobileActionSidebarVisibility = (
  deps: ActionSidebarVisibilityDeps,
  isVisible: boolean,
) => {
  setMobileActionSidebarVisible(deps.base, isVisible);
  deps.base
    .getInputs()
    .background.welcome.setMobileActionSidebarVisibility(isVisible)
    .catch((error) => {
      deps.base.services.errorHandling.captureError(error, {
        context: "Failed to save mobile action sidebar visibility",
        errorClass: "yellow",
      });
    });
};
