import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { ActionRibbonItemId } from "@app/common/features/users/types";
import {
  completeActionRibbonDrag,
  createActionRibbonDrag,
  mergeVisibleActionRibbonOrder,
  resetActionRibbonDragElement,
  updateActionRibbonDrag,
  type ActionRibbonDrag,
} from "./action-ribbon-drag";
import type {
  SidebarLogicDependencies,
  SidebarLogicState,
} from "./logic-state";
import {
  reportedSidebarWrite,
  type SidebarWriteReportDeps,
} from "./sidebar-write-report";
import {
  ACTION_RIBBON_DROP_CLICK_SUPPRESSION_MS,
  type ActionRibbonPointerEvent,
} from "../../utils/sidebar-constants";

/**
 * The reorder of the action ribbon buttons by drag: the order to save, the
 * drag in progress and the suppression of the click that ends a drag. The
 * sidebar Logic owns the record.
 */
export type ActionRibbonReorder = {
  pendingOrder: ActionRibbonItemId[] | null;
  drag: ActionRibbonDrag | null;
  suppressNextClick: boolean;
  clickSuppressionTimer: ReturnType<typeof setTimeout> | null;
};

export type ActionRibbonReorderDeps = SidebarWriteReportDeps & {
  globalLogic: {
    state: Pick<SidebarLogicDependencies["globalLogic"]["state"], "user">;
  };
  /** The signal of the sidebar Logic. */
  signal: AbortSignal;
  reorder: ActionRibbonReorder;
  setState: (
    patch: Partial<
      Pick<SidebarLogicState, "isActionRibbonDragging" | "actionRibbonOrder">
    >,
  ) => void;
  cancelRibbonClose: () => void;
  bgModules: Pick<SidebarLogicDependencies["bgModules"], "settings">;
  logger: Pick<SidebarLogicDependencies["services"]["logger"], "error">;
};

export function createActionRibbonReorder(): ActionRibbonReorder {
  return {
    pendingOrder: null,
    drag: null,
    suppressNextClick: false,
    clickSuppressionTimer: null,
  };
}

function clearClickSuppressionTimer(reorder: ActionRibbonReorder) {
  if (reorder.clickSuppressionTimer != null) {
    clearTimeout(reorder.clickSuppressionTimer);
    reorder.clickSuppressionTimer = null;
  }
}

/** Forgets the reorder when the sidebar disconnects. */
export function resetActionRibbonReorder(reorder: ActionRibbonReorder) {
  reorder.pendingOrder = null;
  if (reorder.drag != null) {
    resetActionRibbonDragElement(reorder.drag);
    reorder.drag = null;
  }
  reorder.suppressNextClick = false;
  clearClickSuppressionTimer(reorder);
}

export function startActionRibbonReorder(deps: ActionRibbonReorderDeps) {
  deps.cancelRibbonClose();
  clearClickSuppressionTimer(deps.reorder);
  deps.reorder.suppressNextClick = true;
  deps.setState({ isActionRibbonDragging: true });
}

/** True once for the click that ends a drag. */
export function consumeActionRibbonClickSuppression(
  reorder: ActionRibbonReorder,
) {
  if (!reorder.suppressNextClick) {
    return false;
  }

  reorder.suppressNextClick = false;
  clearClickSuppressionTimer(reorder);
  return true;
}

export type ActionRibbonClickEvent = {
  preventDefault(): void;
  stopPropagation(): void;
};

export function clickActionRibbonButton<
  ClickEvent extends ActionRibbonClickEvent,
>(
  reorder: ActionRibbonReorder,
  event: ClickEvent,
  onClick: (event: ClickEvent) => void,
): void {
  if (consumeActionRibbonClickSuppression(reorder)) {
    event.preventDefault();
    event.stopPropagation();
    return;
  }

  event.stopPropagation();
  onClick(event);
}

export function previewActionRibbonOrder(
  deps: Pick<ActionRibbonReorderDeps, "reorder" | "setState">,
  currentOrder: ActionRibbonItemId[],
  visibleOrder: ActionRibbonItemId[],
) {
  const nextOrder = mergeVisibleActionRibbonOrder(currentOrder, visibleOrder);

  deps.reorder.pendingOrder = nextOrder;
  deps.setState({ actionRibbonOrder: nextOrder });
}

export function pointerDownActionRibbonItem(
  reorder: ActionRibbonReorder,
  {
    event,
    itemId,
    fullOrder,
    visibleOrder,
  }: {
    event: ActionRibbonPointerEvent;
    itemId: ActionRibbonItemId;
    fullOrder: ActionRibbonItemId[];
    visibleOrder: ActionRibbonItemId[];
  },
) {
  if (event.button !== 0 || reorder.drag != null) {
    return;
  }
  reorder.drag = createActionRibbonDrag(event, itemId, fullOrder, visibleOrder);
}

export function pointerMoveActionRibbonItem(
  deps: ActionRibbonReorderDeps,
  event: ActionRibbonPointerEvent,
) {
  const drag = deps.reorder.drag;
  if (drag == null || drag.pointerId !== event.pointerId) {
    return;
  }
  updateActionRibbonDrag(drag, event, {
    onStartReorder: () => startActionRibbonReorder(deps),
    onPreviewOrder: (fullOrder, visibleOrder) => {
      previewActionRibbonOrder(deps, fullOrder, visibleOrder);
      return deps.reorder.pendingOrder ?? fullOrder;
    },
  });
}

export function endActionRibbonItemPointer(
  deps: ActionRibbonReorderDeps,
  event: ActionRibbonPointerEvent,
) {
  const drag = deps.reorder.drag;
  if (drag == null || drag.pointerId !== event.pointerId) {
    return;
  }
  deps.reorder.drag = null;
  if (!completeActionRibbonDrag(drag, event)) {
    return;
  }
  void finishActionRibbonReorder(deps);
}

function logOrderFailure(
  deps: Pick<ActionRibbonReorderDeps, "logger">,
  error: unknown,
): void {
  deps.logger.error("Failed to persist action ribbon order", { error });
}

/** Rule W: the new order and its failure report finish also after the page closes. */
function finishActionRibbonReorderEffect(
  deps: ActionRibbonReorderDeps,
): Effect.Effect<void> {
  return Effect.uninterruptible(
    Effect.gen(function* () {
      const { reorder, signal } = deps;
      reorder.clickSuppressionTimer = setTimeout(() => {
        reorder.suppressNextClick = false;
        reorder.clickSuppressionTimer = null;
      }, ACTION_RIBBON_DROP_CLICK_SUPPRESSION_MS);
      deps.setState({ isActionRibbonDragging: false });
      const order = reorder.pendingOrder;
      if (order == null) {
        return;
      }

      const expectedUserId = deps.globalLogic.state.user?.id;
      yield* reportedSidebarWrite(deps, {
        write: () =>
          deps.bgModules.settings.updateActionRibbonOrder(order, {
            expectedUserId,
          }),
        context: "sidebar-save-action-ribbon-order",
        message: "Could not save the order of the buttons.",
      }).pipe(
        Effect.catch((error) =>
          Effect.sync(() => logOrderFailure(deps, error)),
        ),
      );
      if (reorder.pendingOrder !== order) {
        return;
      }
      reorder.pendingOrder = null;
      if (!signal.aborted) {
        deps.setState({ actionRibbonOrder: undefined });
      }
    }),
  );
}

/** Ends the drag and saves the new order of the buttons. */
export function finishActionRibbonReorder(
  deps: ActionRibbonReorderDeps,
): Promise<void> {
  return runBoundaryEffect(finishActionRibbonReorderEffect(deps));
}
