import { preloadSidebarDashboard } from "./dashboard-surface";
import type {
  SidebarLogicDependencies,
  SidebarLogicState,
} from "./logic-state";
import {
  cancelShortcutSaveRibbonClose,
  cancelSidebarRibbonClose,
  type SidebarRibbonClose,
} from "./sidebar-ribbon-close";
import type { Mode } from "./sidebar-logic";

export type SidebarModeChangeDeps = {
  ribbonClose: SidebarRibbonClose;
  globalLogic: Pick<
    SidebarLogicDependencies["globalLogic"],
    "state" | "setSidebarOpen" | "getActiveEditor"
  >;
  bgModules: Pick<SidebarLogicDependencies["bgModules"], "errorHandling">;
  getState: () => SidebarLogicState;
  setState: (patch: Partial<SidebarLogicState>) => void;
  getInputs: () => Pick<
    SidebarLogicDependencies,
    "events" | "shadowRoot" | "uiCapabilities"
  >;
  /** True while a request to open the sidebar floating is on its way. */
  floatNextOpen: () => boolean;
};

function blurActiveElement(deps: SidebarModeChangeDeps) {
  const activeEditor = deps.globalLogic.getActiveEditor();
  if (activeEditor) {
    activeEditor.onBlur();
  }

  const { shadowRoot } = deps.getInputs();
  if (shadowRoot?.activeElement instanceof HTMLElement) {
    shadowRoot.activeElement.blur();
  }
}

/**
 * Shows the sidebar in the mode: a phone shows the ribbon for the default
 * mode. Closing the open sidebar ends the editing in it and tells the page.
 */
export async function changeSidebarMode(
  deps: SidebarModeChangeDeps,
  mode: Mode,
  options?: {
    force?: boolean;
    state?: Pick<SidebarLogicState, "initialDashboardEventBatch">;
  },
) {
  const state = deps.getState();
  const wasSidebar = state.mode === "sidebar";
  cancelSidebarRibbonClose(deps.ribbonClose);

  const isMobile = deps.globalLogic.state.isMobile;
  const finalMode = mode === "default" && isMobile ? "ribbon" : mode;
  if (finalMode === "ribbon") {
    deps
      .getInputs()
      .uiCapabilities.dashboard.preloadSettings(deps.bgModules.errorHandling);
    preloadSidebarDashboard(deps.bgModules.errorHandling);
  } else {
    cancelShortcutSaveRibbonClose(deps.ribbonClose);
  }

  deps.setState({
    mode: finalMode,
    hasSidebarBeenOpened:
      deps.getState().hasSidebarBeenOpened || finalMode === "sidebar",
    ...(finalMode === "sidebar" && !wasSidebar
      ? { isFloating: deps.floatNextOpen() }
      : {}),
    ...(finalMode !== "sidebar" && deps.getState().setForceOpen
      ? { setForceOpen: false }
      : {}),
    ...options?.state,
  });
  deps.globalLogic.setSidebarOpen(finalMode === "sidebar");
  if (finalMode !== "sidebar") {
    blurActiveElement(deps);
    if (wasSidebar) {
      deps.getInputs().events.emitDetached({ type: "sidebarClose" });
    }
  }
}
