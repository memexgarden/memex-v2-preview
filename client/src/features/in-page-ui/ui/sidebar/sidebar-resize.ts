import type {
  SidebarLogicDependencies,
  SidebarLogicState,
} from "./logic-state";
import { SIDEBAR_MIN_WIDTH } from "../../utils/sidebar-constants";

/** The resize by pointer in progress. The sidebar Logic owns the record. */
export type SidebarResizeFrame = {
  pendingWidth: number | null;
  animationFrameId: number | null;
  restoreStyles: (() => void) | null;
};

export type SidebarResizeDeps = {
  frame: SidebarResizeFrame;
  globalLogic: Pick<
    SidebarLogicDependencies["globalLogic"],
    "checkExtensionValidity" | "plugins"
  >;
  getState: () => Pick<SidebarLogicState, "isResizing" | "width">;
  setState: (
    patch: Partial<Pick<SidebarLogicState, "isResizing" | "width">>,
  ) => void;
  getInputs: () => Pick<
    SidebarLogicDependencies,
    | "onResizeStart"
    | "onResizeEnd"
    | "onHostLayoutUpdate"
    | "initialWidth"
    | "maxWidth"
  >;
  /** The document listeners of the resize, as stable functions. */
  listeners: {
    resize: (event: MouseEvent) => void;
    resizeTouch: (event: TouchEvent) => void;
    stopResizing: () => void;
  };
};

export function createSidebarResizeFrame(): SidebarResizeFrame {
  return { pendingWidth: null, animationFrameId: null, restoreStyles: null };
}

export function cleanupSidebarResize(deps: SidebarResizeDeps) {
  const { frame, listeners } = deps;
  const wasResizing = deps.getState().isResizing;
  document.removeEventListener("mousemove", listeners.resize, true);
  document.removeEventListener("mouseup", listeners.stopResizing, true);
  document.removeEventListener("touchmove", listeners.resizeTouch, true);
  document.removeEventListener("touchend", listeners.stopResizing, true);
  document.removeEventListener("touchcancel", listeners.stopResizing, true);
  cancelPendingResizeWidth(frame);
  frame.restoreStyles?.();
  frame.restoreStyles = null;
  deps.setState({ isResizing: false });
  if (wasResizing) {
    deps.getInputs().onResizeEnd?.(deps.getState().width);
  }
}

function cancelPendingResizeWidth(frame: SidebarResizeFrame) {
  if (frame.animationFrameId != null) {
    window.cancelAnimationFrame(frame.animationFrameId);
    frame.animationFrameId = null;
  }
  frame.pendingWidth = null;
}

function commitPendingResizeWidth(deps: SidebarResizeDeps) {
  const width = deps.frame.pendingWidth;
  deps.frame.pendingWidth = null;
  if (typeof width === "number") {
    deps.setState({ width });
  }
}

function flushPendingResizeWidth(deps: SidebarResizeDeps) {
  if (deps.frame.animationFrameId != null) {
    window.cancelAnimationFrame(deps.frame.animationFrameId);
    deps.frame.animationFrameId = null;
  }
  commitPendingResizeWidth(deps);
}

function scheduleResizeWidthUpdate(deps: SidebarResizeDeps, width: number) {
  const { frame } = deps;
  frame.pendingWidth = width;
  if (frame.animationFrameId != null) {
    return;
  }

  frame.animationFrameId = window.requestAnimationFrame(() => {
    frame.animationFrameId = null;
    commitPendingResizeWidth(deps);
  });
}

/** Sets the width up to the pointer, in the next animation frame. */
export function resizeSidebarToClientX(
  deps: SidebarResizeDeps,
  clientX: number,
) {
  const minWidth = SIDEBAR_MIN_WIDTH;

  const newWidth = window.innerWidth - clientX;
  if (newWidth >= minWidth && newWidth <= (deps.getInputs().maxWidth ?? 1200)) {
    scheduleResizeWidthUpdate(deps, newWidth);
  }
}

export function resizeSidebarFromTouch(deps: SidebarResizeDeps, e: TouchEvent) {
  const touch = e.touches[0] ?? e.changedTouches[0];
  if (!touch) {
    return;
  }

  e.preventDefault();
  resizeSidebarToClientX(deps, touch.clientX);
}

/** Ends the resize and saves the width on this device. */
export async function stopSidebarResize(deps: SidebarResizeDeps) {
  flushPendingResizeWidth(deps);
  const resizedWidth = deps.getState().width;
  const shouldPersistWidth =
    deps.getState().isResizing && typeof resizedWidth === "number";

  cleanupSidebarResize(deps);

  if (
    !shouldPersistWidth ||
    deps.getInputs().onHostLayoutUpdate ||
    deps.globalLogic.checkExtensionValidity()
  ) {
    return;
  }

  await deps.globalLogic.plugins.settings.updateSidebarModeLocalConfig({
    sidebarWidth: resizedWidth,
  });
}

export function resizeSidebarFromKeyboard(
  deps: SidebarResizeDeps,
  event: { key: string; preventDefault(): void },
) {
  const inputs = deps.getInputs();
  const min = SIDEBAR_MIN_WIDTH;
  const max = inputs.maxWidth ?? 1200;
  const width = Math.min(
    max,
    deps.getState().width ?? inputs.initialWidth ?? min,
  );
  const requested: Record<string, number> = {
    ArrowLeft: width + 24,
    ArrowRight: width - 24,
    Home: min,
    End: max,
  };
  if (!Object.hasOwn(requested, event.key)) return;
  event.preventDefault();
  const next = Math.min(max, Math.max(min, requested[event.key]));
  if (next === width) return;
  inputs.onResizeStart?.();
  deps.setState({ width: next });
  inputs.onResizeEnd?.(next);
}

export function startSidebarResize(deps: SidebarResizeDeps) {
  if (deps.getState().isResizing) {
    return;
  }

  const { listeners } = deps;
  document.addEventListener("mousemove", listeners.resize, true);
  document.addEventListener("mouseup", listeners.stopResizing, true);
  document.addEventListener("touchmove", listeners.resizeTouch, {
    capture: true,
    passive: false,
  });
  document.addEventListener("touchend", listeners.stopResizing, true);
  document.addEventListener("touchcancel", listeners.stopResizing, true);
  deps.getInputs().onResizeStart?.();
  const bodyStyle = document.body.style;
  const previousStyles = ["cursor", "user-select"].map((property) => ({
    property,
    value: bodyStyle.getPropertyValue(property),
    priority: bodyStyle.getPropertyPriority(property),
  }));
  deps.frame.restoreStyles = () => {
    for (const { property, value, priority } of previousStyles) {
      bodyStyle.setProperty(property, value, priority);
    }
  };
  bodyStyle.cursor = "ew-resize";
  bodyStyle.userSelect = "none";
  deps.setState({ isResizing: true });
}
