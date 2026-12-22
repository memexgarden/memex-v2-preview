import type {
  SidebarLogicDependencies,
  SidebarLogicState,
} from "./logic-state";
import {
  DEFAULT_RIBBON_CLOSE_DELAY_MS,
  DEFAULT_SHORTCUT_SAVE_RIBBON_VISIBLE_MS,
} from "../../utils/sidebar-constants";
import type { Mode } from "./sidebar-logic";

/**
 * The timers that close the ribbon, and the mode that the ribbon shown after
 * a save by shortcut goes back to. The sidebar Logic owns the record.
 */
export type SidebarRibbonClose = {
  closeTimer: ReturnType<typeof setTimeout> | null;
  shortcutSaveCloseTimer: ReturnType<typeof setTimeout> | null;
  shortcutSaveRestoreMode: Extract<Mode, "default" | "hidden"> | null;
};

export type SidebarRibbonCloseDeps = {
  ribbonClose: SidebarRibbonClose;
  globalLogic: Pick<SidebarLogicDependencies["globalLogic"], "state">;
  getState: () => Pick<
    SidebarLogicState,
    "isAutoHighlightActive" | "isTagPickerOpen" | "mode"
  >;
  getInputs: () => Pick<
    SidebarLogicDependencies,
    "ribbonCloseDelayMs" | "shortcutSaveRibbonVisibleMs"
  >;
  setMode: (mode: Mode) => Promise<void>;
  closeTagPicker: () => void;
};

export function createSidebarRibbonClose(): SidebarRibbonClose {
  return {
    closeTimer: null,
    shortcutSaveCloseTimer: null,
    shortcutSaveRestoreMode: null,
  };
}

/** The mode that the ribbon goes back to when it closes. */
export function getRibbonRestoreMode(ribbonClose: SidebarRibbonClose) {
  return ribbonClose.shortcutSaveRestoreMode ?? "default";
}

export function scheduleSidebarRibbonClose(deps: SidebarRibbonCloseDeps) {
  const { ribbonClose } = deps;
  if (deps.getState().isAutoHighlightActive) {
    return;
  }
  if (deps.globalLogic.state.isMobile) {
    return;
  }
  cancelSidebarRibbonClose(ribbonClose);

  ribbonClose.closeTimer = setTimeout(() => {
    const modeToRestore = getRibbonRestoreMode(ribbonClose);
    const state = deps.getState();
    if (!state.isTagPickerOpen && state.mode !== "hidden") {
      deps.setMode(modeToRestore);
    }
    ribbonClose.closeTimer = null;
  }, deps.getInputs().ribbonCloseDelayMs ?? DEFAULT_RIBBON_CLOSE_DELAY_MS);
}

export function cancelSidebarRibbonClose(ribbonClose: SidebarRibbonClose) {
  if (!ribbonClose.closeTimer) {
    return;
  }
  clearTimeout(ribbonClose.closeTimer);
  ribbonClose.closeTimer = null;
}

export function cancelShortcutSaveRibbonClose(ribbonClose: SidebarRibbonClose) {
  if (ribbonClose.shortcutSaveCloseTimer) {
    clearTimeout(ribbonClose.shortcutSaveCloseTimer);
    ribbonClose.shortcutSaveCloseTimer = null;
  }
  ribbonClose.shortcutSaveRestoreMode = null;
}

/** Shows the ribbon for a short time after a save by shortcut. */
export async function revealShortcutSaveRibbon(
  deps: SidebarRibbonCloseDeps & { signal: AbortSignal },
  previousMode: Mode,
) {
  const { signal, ribbonClose } = deps;
  if (previousMode === "sidebar" || previousMode === "ribbon") {
    return;
  }

  const restoreMode = previousMode === "hidden" ? "hidden" : "default";
  cancelShortcutSaveRibbonClose(ribbonClose);
  await deps.setMode("ribbon");
  if (signal.aborted) {
    return;
  }
  ribbonClose.shortcutSaveRestoreMode = restoreMode;
  ribbonClose.shortcutSaveCloseTimer = setTimeout(() => {
    ribbonClose.shortcutSaveCloseTimer = null;

    const state = deps.getState();
    if (state.mode !== "ribbon" || state.isTagPickerOpen) {
      if (state.mode !== "ribbon") {
        ribbonClose.shortcutSaveRestoreMode = null;
      }
      return;
    }

    const modeToRestore = getRibbonRestoreMode(ribbonClose);
    ribbonClose.shortcutSaveRestoreMode = null;
    void deps.setMode(modeToRestore);
  }, deps.getInputs().shortcutSaveRibbonVisibleMs ?? DEFAULT_SHORTCUT_SAVE_RIBBON_VISIBLE_MS);
}

export function closeSidebarRibbonNow(deps: SidebarRibbonCloseDeps) {
  if (deps.getState().isAutoHighlightActive) {
    return;
  }
  cancelSidebarRibbonClose(deps.ribbonClose);

  if (deps.getState().isTagPickerOpen) {
    deps.closeTagPicker();
    return;
  }

  if (deps.getState().mode === "ribbon" && !deps.globalLogic.state.isMobile) {
    deps.setMode(getRibbonRestoreMode(deps.ribbonClose));
  }
}
