import { sleep } from "@/features/core/utils/sleep";
import type {
  SidebarLogicDependencies,
  SidebarLogicState,
} from "./logic-state";
import type { Mode } from "./sidebar-logic";
import {
  getRibbonRestoreMode,
  type SidebarRibbonClose,
} from "./sidebar-ribbon-close";

/** The open request of the tag picker. The sidebar Logic owns the record. */
export type SidebarTagPickerRequest = {
  pending: { targetElement?: HTMLElement; signal: AbortSignal } | null;
};

export type SidebarTagPickerDeps = {
  tagPicker: SidebarTagPickerRequest;
  ribbonClose: SidebarRibbonClose;
  globalLogic: Pick<SidebarLogicDependencies["globalLogic"], "state">;
  getState: () => Pick<SidebarLogicState, "mode">;
  setState: (
    patch: Partial<
      Pick<SidebarLogicState, "isTagPickerOpen" | "tagPickerTargetElement">
    >,
  ) => void;
  setMode: (mode: Mode) => Promise<void>;
};

/** Keeps the open request and shows the ribbon that holds the tag picker. */
export function requestTagPicker(
  deps: SidebarTagPickerDeps & { signal: AbortSignal },
  options?: { targetElement?: HTMLElement },
) {
  deps.tagPicker.pending = {
    targetElement: options?.targetElement,
    signal: deps.signal,
  };
  if (deps.getState().mode === "default" && !deps.globalLogic.state.isMobile) {
    deps.setMode("ribbon");
  }
}

/** Opens the tag picker after the ribbon renders, unless the request ended. */
export async function showRequestedTagPicker(deps: SidebarTagPickerDeps) {
  await sleep(0);
  const request = deps.tagPicker.pending;
  if (request == null || request.signal.aborted) {
    return;
  }
  deps.setState({
    isTagPickerOpen: true,
    tagPickerTargetElement: request.targetElement,
  });
}

export function closeSidebarTagPicker(
  deps: SidebarTagPickerDeps,
  options?: { keepRibbonOpen?: boolean },
) {
  deps.tagPicker.pending = null;
  deps.setState({
    isTagPickerOpen: false,
    tagPickerTargetElement: undefined,
  });
  if (
    !options?.keepRibbonOpen &&
    deps.getState().mode === "ribbon" &&
    !deps.globalLogic.state.isMobile
  ) {
    deps.setMode(getRibbonRestoreMode(deps.ribbonClose));
  }
}
