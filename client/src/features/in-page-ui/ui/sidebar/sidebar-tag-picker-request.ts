import { Effect } from "effect";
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

/**
 * Opens the tag picker after the ribbon renders, unless the request ended.
 * `signal` is the signal of the sidebar's run. A request that a reconnect
 * replaced has a signal of its own in the pending record.
 */
export function showRequestedTagPickerEffect(
  deps: SidebarTagPickerDeps,
  signal: AbortSignal,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    // Effect.sleep(0) does not wait for a browser task, and the ribbon needs one.
    yield* Effect.tryPromise({
      try: (sleepSignal) => sleep(0, sleepSignal),
      catch: (error) => error,
    });
    if (signal.aborted) {
      return;
    }
    const request = deps.tagPicker.pending;
    if (request == null || request.signal.aborted) {
      return;
    }
    deps.setState({
      isTagPickerOpen: true,
      tagPickerTargetElement: request.targetElement,
    });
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
