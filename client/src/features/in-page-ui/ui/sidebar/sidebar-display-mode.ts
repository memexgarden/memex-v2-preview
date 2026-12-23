import type { SidebarModeLocalConfig } from "@app/common/features/users/types";
import type {
  SidebarLogicDependencies,
  SidebarLogicState,
} from "./logic-state";

type SidebarMode = "sideBySide" | "overlay";

export type SidebarDisplayModeDeps = {
  /** The mode that the settings gave last. The sidebar Logic owns the record. */
  configured: { mode: SidebarMode | undefined };
  globalLogic: Pick<
    SidebarLogicDependencies["globalLogic"],
    "plugins" | "events"
  >;
  bgModules: Pick<SidebarLogicDependencies["bgModules"], "errorHandling">;
  getState: () => Pick<SidebarLogicState, "displayMode">;
  setState: (patch: Partial<Pick<SidebarLogicState, "displayMode">>) => void;
  getInputs: () => Pick<
    SidebarLogicDependencies,
    "onHostLayoutUpdate" | "defaultSidebarMode"
  >;
};

/** The sidebar settings of this device. */
export function getSidebarModeConfig(
  globalLogic: Pick<SidebarLogicDependencies["globalLogic"], "plugins">,
): Partial<SidebarModeLocalConfig> | undefined {
  return globalLogic.plugins.settings.state.settings?.inpageUi?.find(
    (item) => item.id === "sidebarMode",
  )?.localConfig as Partial<SidebarModeLocalConfig> | undefined;
}

/** Follows a display mode that the settings changed. */
export function syncSidebarDisplayModeFromSettings(
  deps: SidebarDisplayModeDeps,
): void {
  if (deps.getInputs().onHostLayoutUpdate) return;
  const configuredMode = getSidebarModeConfig(deps.globalLogic)?.mode;
  if (configuredMode === deps.configured.mode) {
    return;
  }
  deps.configured.mode = configuredMode;
  const effectiveMode =
    configuredMode ?? deps.getInputs().defaultSidebarMode ?? "overlay";
  const nextDisplayMode =
    effectiveMode === "sideBySide" ? "sidepanel" : "overlay";
  if (deps.getState().displayMode !== nextDisplayMode) {
    deps.setState({ displayMode: nextDisplayMode });
  }
}

/** Shows the display mode and saves it on this device. */
export async function saveSidebarDisplayMode(
  deps: SidebarDisplayModeDeps,
  mode: SidebarMode,
) {
  deps.configured.mode = mode;
  deps.setState({
    displayMode: mode === "sideBySide" ? "sidepanel" : "overlay",
  });
  // Reader layout belongs to this reader, not to the extension's settings.
  if (deps.getInputs().onHostLayoutUpdate) return;
  try {
    await deps.globalLogic.plugins.settings.updateSidebarModeLocalConfig({
      mode,
    });
  } catch (error) {
    // oxlint-disable-next-line architecture/logic-signal -- Rule W: the person's display mode is saved also after the sidebar closes, so its failure is still reported.
    deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "sidebar-set-display-mode",
        errorClass: "red",
      },
    });
    // oxlint-disable-next-line architecture/logic-signal -- Rule W: the person's display mode was not saved, and the person is told also when the sidebar closed meanwhile.
    deps.globalLogic.events.emitDetached({
      type: "showError",
      errorCategory: "red",
      message: "Could not save sidebar display mode.",
    });
  }
}
