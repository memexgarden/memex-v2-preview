import type { ResourcePickerRow } from "@/features/core/ui/components/resource-picker/types";
import { getVisibleNodes } from "../ui/visible-nodes";
import {
  findVisibleNode,
  isInMobileEditMode,
  isReadOnly,
  isTagOnlyPicker,
} from "./tag-picker-context-queries";
import { isSpecialTag } from "./tag-picker-selectors";
import {
  handleDragEnd,
  handleDragLeave,
  handleDragOver,
  handleDragStart,
} from "./tag-picker-drag-operations";
import { handleDrop } from "./tag-picker-drop-operations";
import type {
  TagPickerOperationContext,
  TagPickerMobilePointerHandlers,
} from "./tag-picker-operation-context";
import type { TagPickerTreeNode } from "../ui/tag-picker-logic-types";

type TagPickerMobileDragOperationsDeps = Pick<
  TagPickerOperationContext,
  | "deps"
  | "runtime"
  | "queues"
  | "getState"
  | "setState"
  | "getInputs"
  | "getSnapshot"
  | "runQueuedTask"
>;

// Touch reordering in mobile edit mode, driven by window pointer events.
function createMobileDragEvent(
  event: PointerEvent | React.PointerEvent,
  currentTarget: HTMLElement,
): React.DragEvent<HTMLElement> {
  return {
    preventDefault: () => event.preventDefault(),
    stopPropagation: () => event.stopPropagation(),
    currentTarget,
    clientX: event.clientX,
    clientY: event.clientY,
    shiftKey: event.shiftKey,
    dataTransfer: { dropEffect: "move" },
  } as unknown as React.DragEvent<HTMLElement>;
}

function getMobileDragTarget(
  ctx: TagPickerMobileDragOperationsDeps,
  event: PointerEvent | React.PointerEvent,
): { node: TagPickerTreeNode; element: HTMLElement } | undefined {
  const tagList = ctx.runtime.tagListElement;
  if (!tagList) {
    return undefined;
  }

  const rows = Array.from(
    tagList.querySelectorAll<HTMLElement>("[data-tag-picker-row-id]"),
  );
  if (rows.length === 0) {
    return undefined;
  }

  const containingRow = rows.find((row) => {
    const rect = row.getBoundingClientRect();
    return (
      event.clientX >= rect.left &&
      event.clientX <= rect.right &&
      event.clientY >= rect.top &&
      event.clientY <= rect.bottom
    );
  });
  const listRect = tagList.getBoundingClientRect();
  const fallbackRow =
    event.clientY < listRect.top
      ? rows[0]
      : event.clientY > listRect.bottom
        ? rows[rows.length - 1]
        : undefined;
  const element = containingRow ?? fallbackRow;
  if (!element) {
    return undefined;
  }

  const rowId = element.dataset.tagPickerRowId;
  const node = getVisibleNodes(ctx.getSnapshot()).find(
    (candidate) => candidate.rowId === rowId,
  );
  if (!node) {
    return undefined;
  }

  return { node, element };
}

function updateMobileDragTarget(
  ctx: TagPickerMobileDragOperationsDeps,
  event: PointerEvent | React.PointerEvent,
): void {
  const dragState = ctx.runtime.mobileDragState;
  if (!dragState) {
    return;
  }

  const target = getMobileDragTarget(ctx, event);
  if (!target) {
    handleDragLeave(ctx);
    dragState.targetRowId = undefined;
    return;
  }

  if (isSpecialTag(ctx, target.node.id) && target.node.type === "folder") {
    handleDragLeave(ctx);
    dragState.targetRowId = undefined;
    return;
  }

  handleDragOver(
    ctx,
    target.node.rowId,
    createMobileDragEvent(event, target.element),
  );
  dragState.targetRowId =
    target.node.rowId === dragState.sourceRowId ? undefined : target.node.rowId;
}

export function removeMobileDragListeners(
  ctx: TagPickerMobileDragOperationsDeps,
): void {
  window.removeEventListener(
    "pointermove",
    getMobilePointerHandlers(ctx).move,
    true,
  );
  window.removeEventListener(
    "pointerup",
    getMobilePointerHandlers(ctx).up,
    true,
  );
  window.removeEventListener(
    "pointercancel",
    getMobilePointerHandlers(ctx).cancel,
    true,
  );
}

function finishMobileDrag(
  ctx: TagPickerMobileDragOperationsDeps,
  event: PointerEvent,
  shouldDrop: boolean,
): void {
  const dragState = ctx.runtime.mobileDragState;
  if (!dragState || dragState.pointerId !== event.pointerId) {
    return;
  }

  event.preventDefault();
  event.stopPropagation();
  removeMobileDragListeners(ctx);
  if (dragState.handle.hasPointerCapture?.(event.pointerId)) {
    dragState.handle.releasePointerCapture(event.pointerId);
  }
  ctx.runtime.mobileDragState = null;

  if (shouldDrop && dragState.targetRowId) {
    void handleDrop(ctx, dragState.targetRowId);
  } else {
    handleDragEnd(ctx);
  }
}

function handleMobilePointerMove(
  ctx: TagPickerMobileDragOperationsDeps,
  event: PointerEvent,
): void {
  const dragState = ctx.runtime.mobileDragState;
  if (!dragState || dragState.pointerId !== event.pointerId) {
    return;
  }

  event.preventDefault();
  event.stopPropagation();
  updateMobileDragTarget(ctx, event);
}

function handleMobilePointerUp(
  ctx: TagPickerMobileDragOperationsDeps,
  event: PointerEvent,
): void {
  finishMobileDrag(ctx, event, true);
}

function handleMobilePointerCancel(
  ctx: TagPickerMobileDragOperationsDeps,
  event: PointerEvent,
): void {
  finishMobileDrag(ctx, event, false);
}

export function startMobileReorder(
  ctx: TagPickerMobileDragOperationsDeps,
  row: ResourcePickerRow,
  event: React.PointerEvent<HTMLButtonElement>,
): void {
  const tagNode = findVisibleNode(ctx, row.rowId);
  if (
    !tagNode ||
    !isInMobileEditMode(ctx) ||
    isReadOnly(ctx) ||
    isTagOnlyPicker(ctx) ||
    event.button !== 0 ||
    isSpecialTag(ctx, tagNode.id)
  ) {
    return;
  }

  event.preventDefault();
  event.stopPropagation();
  removeMobileDragListeners(ctx);
  event.currentTarget.setPointerCapture?.(event.pointerId);
  ctx.runtime.mobileDragState = {
    pointerId: event.pointerId,
    sourceRowId: tagNode.rowId,
    handle: event.currentTarget,
  };
  handleDragStart(ctx, tagNode);
  updateMobileDragTarget(ctx, event);
  window.addEventListener(
    "pointermove",
    getMobilePointerHandlers(ctx).move,
    true,
  );
  window.addEventListener("pointerup", getMobilePointerHandlers(ctx).up, true);
  window.addEventListener(
    "pointercancel",
    getMobilePointerHandlers(ctx).cancel,
    true,
  );
}

/** The window listeners of a touch reorder; one set for each picker. */
function getMobilePointerHandlers(
  ctx: TagPickerMobileDragOperationsDeps,
): TagPickerMobilePointerHandlers {
  ctx.runtime.mobilePointerHandlers ??= {
    move: (event: PointerEvent) => handleMobilePointerMove(ctx, event),
    up: (event: PointerEvent) => handleMobilePointerUp(ctx, event),
    cancel: (event: PointerEvent) => handleMobilePointerCancel(ctx, event),
  };
  return ctx.runtime.mobilePointerHandlers;
}
