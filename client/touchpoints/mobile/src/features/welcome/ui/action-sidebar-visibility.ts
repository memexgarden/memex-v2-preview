import type { WelcomeScreenContext } from "./welcome-screen-sessions";
import { setMobileActionSidebarVisible } from "./welcome-screen-state-updates";

export const loadMobileActionSidebarVisibility = (
  deps: Pick<
    WelcomeScreenContext,
    "services" | "getInputs" | "getState" | "setState" | "sidebar"
  >,
): (() => void) => {
  const signal = deps.sidebar.sidebarVisibilityRequest.start();
  deps.setState({
    loadSidebarVisibilityState: "running",
    loadSidebarVisibilityError: null,
  });
  deps
    .getInputs()
    .background.welcome.getMobileActionSidebarVisibility()
    .then((isVisible) => {
      if (signal.aborted) {
        return;
      }
      if (isVisible != null) {
        setMobileActionSidebarVisible(deps, isVisible);
      }
      deps.setState({ loadSidebarVisibilityState: "success" });
    })
    .catch((error) => {
      if (signal.aborted) return;
      deps.services.errorHandling.captureError(error, {
        context: "Failed to load mobile action sidebar visibility",
        errorClass: "yellow",
      });
      deps.setState({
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
  deps: Pick<
    WelcomeScreenContext,
    "services" | "getInputs" | "getState" | "setState"
  >,
  isVisible: boolean,
) => {
  setMobileActionSidebarVisible(deps, isVisible);
  deps
    .getInputs()
    .background.welcome.setMobileActionSidebarVisibility(isVisible)
    .catch((error) => {
      deps.services.errorHandling.captureError(error, {
        context: "Failed to save mobile action sidebar visibility",
        errorClass: "yellow",
      });
    });
};
