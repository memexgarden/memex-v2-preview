import {
  FOLDER_MEMBER_DRAG_MIME_TYPE,
  SEARCH_RESULT_DRAG_MIME_TYPE,
  type FolderMemberDragPayload,
  parseFolderMemberDragPayload,
  parseSearchResultDragPayload,
} from "@/features/tag-picker/drag-drop";
import {
  getRootFolderId,
  getViewTagIds,
  getTagEntityById,
} from "../ui/tree-model";
import { getVisibleNodes } from "../ui/visible-nodes";
import { toggleFolderExpansion } from "./tag-picker-view-state-operations";
import { isReorderingDisabled } from "./tag-picker-context-queries";
import { getViewById, isSpecialTag } from "./tag-picker-selectors";
import type {
  TagPickerOperationContext,
  TagPickerDragKeyHandlers,
} from "./tag-picker-operation-context";
import type { TagPickerTreeNode } from "../ui/tag-picker-logic-types";

type TagPickerDragOperationsDeps = Pick<
  TagPickerOperationContext,
  "deps" | "runtime" | "getState" | "setState" | "getInputs" | "getSnapshot"
>;

export function handleDragStart(
  ctx: TagPickerDragOperationsDeps,
  node: TagPickerTreeNode,
  isCopying?: boolean,
) {
  if (isReorderingDisabled(ctx)) {
    return;
  }

  window.addEventListener("keydown", getDragKeyHandlers(ctx).keyDown);
  window.addEventListener("keyup", getDragKeyHandlers(ctx).keyUp);
  ctx.setState({
    draggedItem: {
      id: node.id,
      name: node.name,
      parent_id: node.parent_id,
      type: node.type,
    },
    isCopying: !!isCopying,
  });
}

function calculateDropDepth(
  ctx: TagPickerDragOperationsDeps,
  node: TagPickerTreeNode,
  dropPosition: "before" | "after" | "inside",
  mouseX: number,
  rect: DOMRect,
): number {
  if (dropPosition === "inside") {
    return node.depth + 1;
  }

  // The row's content starts 12 px in (stock Button padding and border); each tree level indents 16 px (`w-4`).
  const paddingLeft = 12;
  const indentStep = 16;
  const targetDepth = Math.floor(
    (mouseX - paddingLeft + indentStep / 2) / indentStep,
  );

  const visible = getVisibleNodes(ctx.getSnapshot());
  const nodeIndex = visible.findIndex((n) => n.rowId === node.rowId);

  if (dropPosition === "after") {
    if (node.type === "folder" && node.isExpanded) {
      return node.depth + 1;
    } else {
      const nextNode = visible[nodeIndex + 1];
      const minDepth = nextNode ? nextNode.depth : 0;
      return Math.max(minDepth, Math.min(node.depth, targetDepth));
    }
  } else {
    const prevNode = visible[nodeIndex - 1];
    if (prevNode) {
      const minDepth = node.depth;
      let maxDepth = prevNode.depth;
      if (prevNode.type === "folder" && prevNode.isExpanded) {
        maxDepth = prevNode.depth + 1;
      }
      return Math.max(minDepth, Math.min(maxDepth, targetDepth));
    } else {
      return node.depth;
    }
  }
}

export function handleDragOver(
  ctx: TagPickerDragOperationsDeps,
  rowId: string,
  event: React.DragEvent,
) {
  if (isReorderingDisabled(ctx)) {
    return;
  }

  event.preventDefault();
  const isFolderMemberDrag = hasDraggedFolderMember(event);
  const isCopying =
    ctx.getState().draggedItem?.type === "tag" && event.shiftKey;

  if (event.dataTransfer) {
    event.dataTransfer.dropEffect = isFolderMemberDrag
      ? "copy"
      : isCopying
        ? "link"
        : "move";
  }

  const visible = getVisibleNodes(ctx.getSnapshot());
  const node = visible.find((n) => n.rowId === rowId);
  if (!node) return;

  if (isFolderMemberDrag) {
    const rootFolderId = getRootFolderId(ctx.getSnapshot());
    if (node.type !== "folder" && node.parent_id !== rootFolderId) {
      handleDragLeave(ctx);
      return;
    }
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const y = event.clientY - rect.top;
    const dropPosition =
      node.type === "folder"
        ? "inside"
        : y < rect.height * 0.5
          ? "before"
          : "after";
    const dropDepth = node.type === "folder" ? node.depth + 1 : 0;
    if (
      ctx.getState().dropTargetRowId !== rowId ||
      ctx.getState().dropPosition !== dropPosition ||
      ctx.getState().dropDepth !== dropDepth ||
      ctx.getState().dragPosition?.x !== event.clientX ||
      ctx.getState().dragPosition?.y !== event.clientY
    ) {
      ctx.setState({
        dropTargetRowId: rowId,
        dropPosition,
        dropDepth,
        isCopying: false,
        dragPosition: { x: event.clientX, y: event.clientY },
      });
    }
    return;
  }

  if (!ctx.getState().draggedItem) {
    return;
  }

  if (ctx.getState().draggedItem?.id === node.id) {
    if (
      ctx.getState().dropTargetRowId ||
      ctx.getState().dropPosition ||
      ctx.getState().isCopying !== isCopying ||
      ctx.getState().dragPosition?.x !== event.clientX ||
      ctx.getState().dragPosition?.y !== event.clientY
    ) {
      ctx.setState({
        dropTargetRowId: undefined,
        dropPosition: undefined,
        isCopying,
        dragPosition: { x: event.clientX, y: event.clientY },
      });
    }
    return;
  }

  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
  const y = event.clientY - rect.top;
  const height = rect.height;

  let dropPosition: "before" | "after" | "inside";

  if (node.type === "folder") {
    if (y < height * 0.25) {
      dropPosition = "before";
    } else if (y > height * 0.75) {
      dropPosition = "after";
    } else {
      dropPosition = "inside";
    }
  } else {
    if (y < height * 0.5) {
      dropPosition = "before";
    } else {
      dropPosition = "after";
    }
  }

  const mouseX = event.clientX - rect.left;
  const dropDepth = calculateDropDepth(ctx, node, dropPosition, mouseX, rect);

  if (
    ctx.getState().dropTargetRowId !== rowId ||
    ctx.getState().dropPosition !== dropPosition ||
    ctx.getState().dropDepth !== dropDepth ||
    ctx.getState().isCopying !== isCopying ||
    ctx.getState().dragPosition?.x !== event.clientX ||
    ctx.getState().dragPosition?.y !== event.clientY
  ) {
    ctx.setState({
      dropTargetRowId: rowId,
      dropPosition,
      dropDepth,
      isCopying,
      dragPosition: { x: event.clientX, y: event.clientY },
    });

    if (ctx.runtime.dragOpenTimeout) {
      clearTimeout(ctx.runtime.dragOpenTimeout);
      ctx.runtime.dragOpenTimeout = undefined;
    }

    if (
      dropPosition === "inside" &&
      node.type === "folder" &&
      !node.isExpanded
    ) {
      ctx.runtime.dragOpenTimeout = setTimeout(() => {
        toggleFolderExpansion(ctx, node.id);
        ctx.runtime.dragOpenTimeout = undefined;
      }, 1000);
    }
  }
}

export function handleSearchResultTagOrViewDragOver(
  ctx: TagPickerDragOperationsDeps,
  rowId: string,
  event: React.DragEvent,
) {
  const node = getVisibleNodes(ctx.getSnapshot()).find(
    (n) => n.rowId === rowId,
  );
  if (!node || !canDropSearchResultOnTagOrView(ctx, node, event)) {
    return;
  }

  event.preventDefault();
  event.stopPropagation();
  if (event.dataTransfer) {
    event.dataTransfer.dropEffect = "copy";
  }

  if (
    ctx.getState().dropTargetRowId !== rowId ||
    ctx.getState().dropPosition !== "inside" ||
    ctx.getState().dropDepth !== node.depth ||
    ctx.getState().dragPosition?.x !== event.clientX ||
    ctx.getState().dragPosition?.y !== event.clientY
  ) {
    ctx.setState({
      dropTargetRowId: rowId,
      dropPosition: "inside",
      dropDepth: node.depth,
      isCopying: false,
      dragPosition: { x: event.clientX, y: event.clientY },
    });
  }
}

export function handleSearchResultTagDragOver(
  ctx: TagPickerDragOperationsDeps,
  params: { rowId: string; tagId: string; depth: number },
  event: React.DragEvent,
) {
  if (!canDropSearchResultOnTagId(ctx, params.tagId, event)) {
    return;
  }

  event.preventDefault();
  event.stopPropagation();
  if (event.dataTransfer) {
    event.dataTransfer.dropEffect = "copy";
  }

  if (
    ctx.getState().dropTargetRowId !== params.rowId ||
    ctx.getState().dropPosition !== "inside" ||
    ctx.getState().dropDepth !== params.depth ||
    ctx.getState().dragPosition?.x !== event.clientX ||
    ctx.getState().dragPosition?.y !== event.clientY
  ) {
    ctx.setState({
      dropTargetRowId: params.rowId,
      dropPosition: "inside",
      dropDepth: params.depth,
      isCopying: false,
      dragPosition: { x: event.clientX, y: event.clientY },
    });
  }
}

export function handleSearchResultTagOrViewDragLeave(
  ctx: TagPickerDragOperationsDeps,
) {
  ctx.setState({
    dropTargetRowId: undefined,
    dropPosition: undefined,
    dropDepth: undefined,
    dragPosition: undefined,
  });
}

export function handleDragLeave(ctx: TagPickerDragOperationsDeps) {
  if (isReorderingDisabled(ctx)) {
    return;
  }

  if (ctx.runtime.dragOpenTimeout) {
    clearTimeout(ctx.runtime.dragOpenTimeout);
    ctx.runtime.dragOpenTimeout = undefined;
  }
  ctx.setState({
    dropTargetRowId: undefined,
    dropPosition: undefined,
    dropDepth: undefined,
    dragPosition: undefined,
  });
}

export function handleListDragOver(
  ctx: TagPickerDragOperationsDeps,
  event: React.DragEvent,
) {
  if (isReorderingDisabled(ctx)) {
    return;
  }

  event.preventDefault();
  const isFolderMemberDrag = hasDraggedFolderMember(event);
  if (isFolderMemberDrag) {
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = "copy";
    }
    if (
      ctx.getState().dropTargetRowId ||
      ctx.getState().dropPosition ||
      ctx.getState().dropDepth ||
      ctx.getState().dragPosition?.x !== event.clientX ||
      ctx.getState().dragPosition?.y !== event.clientY
    ) {
      ctx.setState({
        dropTargetRowId: undefined,
        dropPosition: undefined,
        dropDepth: undefined,
        isCopying: false,
        dragPosition: { x: event.clientX, y: event.clientY },
      });
    }
    return;
  }

  const items = getVisibleNodes(ctx.getSnapshot());
  if (items.length === 0) return;

  const isCopying =
    ctx.getState().draggedItem?.type === "tag" && event.shiftKey;

  if (event.dataTransfer) {
    event.dataTransfer.dropEffect = isCopying ? "link" : "move";
  }

  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
  const y = event.clientY - rect.top;

  let targetRowId: string;
  let dropPosition: "before" | "after";

  if (y < rect.height / 2) {
    targetRowId = items[0].rowId;
    dropPosition = "before";
  } else {
    targetRowId = items[items.length - 1].rowId;
    dropPosition = "after";
  }

  const node = items.find((n) => n.rowId === targetRowId);
  if (!node) return;
  if (isSpecialTag(ctx, node.id)) return;

  const mouseX = event.clientX - rect.left;
  const dropDepth = calculateDropDepth(ctx, node, dropPosition, mouseX, rect);

  if (
    ctx.getState().dropTargetRowId !== targetRowId ||
    ctx.getState().dropPosition !== dropPosition ||
    ctx.getState().dropDepth !== dropDepth ||
    ctx.getState().isCopying !== isCopying ||
    ctx.getState().dragPosition?.x !== event.clientX ||
    ctx.getState().dragPosition?.y !== event.clientY
  ) {
    ctx.setState({
      dropTargetRowId: targetRowId,
      dropPosition,
      dropDepth,
      isCopying,
      dragPosition: { x: event.clientX, y: event.clientY },
    });
  }
}

export function handleHeaderDragOver(
  ctx: TagPickerDragOperationsDeps,
  event: React.DragEvent,
) {
  if (isReorderingDisabled(ctx)) {
    return;
  }

  event.preventDefault();
  const isFolderMemberDrag = hasDraggedFolderMember(event);
  if (isFolderMemberDrag) {
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = "copy";
    }
    if (
      ctx.getState().dropTargetRowId ||
      ctx.getState().dropPosition ||
      ctx.getState().dropDepth ||
      ctx.getState().dragPosition?.x !== event.clientX ||
      ctx.getState().dragPosition?.y !== event.clientY
    ) {
      ctx.setState({
        dropTargetRowId: undefined,
        dropPosition: undefined,
        dropDepth: undefined,
        isCopying: false,
        dragPosition: { x: event.clientX, y: event.clientY },
      });
    }
    return;
  }

  const items = getVisibleNodes(ctx.getSnapshot());
  if (items.length === 0) return;

  const isCopying =
    ctx.getState().draggedItem?.type === "tag" && event.shiftKey;

  if (event.dataTransfer) {
    event.dataTransfer.dropEffect = isCopying ? "link" : "move";
  }

  const targetRowId = items[0].rowId;
  const dropPosition = "before";
  const node = items[0];
  const dropDepth = node.depth;

  if (
    ctx.getState().dropTargetRowId !== targetRowId ||
    ctx.getState().dropPosition !== dropPosition ||
    ctx.getState().dropDepth !== dropDepth ||
    ctx.getState().isCopying !== isCopying ||
    ctx.getState().dragPosition?.x !== event.clientX ||
    ctx.getState().dragPosition?.y !== event.clientY
  ) {
    ctx.setState({
      dropTargetRowId: targetRowId,
      dropPosition,
      dropDepth,
      isCopying,
      dragPosition: { x: event.clientX, y: event.clientY },
    });
  }
}

export function handleDragEnd(ctx: TagPickerDragOperationsDeps) {
  window.removeEventListener("keydown", getDragKeyHandlers(ctx).keyDown);
  window.removeEventListener("keyup", getDragKeyHandlers(ctx).keyUp);
  if (ctx.runtime.dragOpenTimeout) {
    clearTimeout(ctx.runtime.dragOpenTimeout);
    ctx.runtime.dragOpenTimeout = undefined;
  }
  ctx.setState({
    draggedItem: undefined,
    dropTargetRowId: undefined,
    dropPosition: undefined,
    dropDepth: undefined,
    isCopying: false,
    dragPosition: undefined,
  });
}

export function getDraggedFolderMemberPayload(
  event: React.DragEvent,
): FolderMemberDragPayload | undefined {
  if (typeof event.dataTransfer?.getData !== "function") {
    return undefined;
  }

  return parseFolderMemberDragPayload(
    event.dataTransfer.getData(FOLDER_MEMBER_DRAG_MIME_TYPE),
  );
}

function hasDraggedFolderMember(event: React.DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes(
    FOLDER_MEMBER_DRAG_MIME_TYPE,
  );
}

export function hasDraggedSearchResult(event: React.DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes(
    SEARCH_RESULT_DRAG_MIME_TYPE,
  );
}

export function getDraggedSearchResultContentId(
  event: React.DragEvent,
): string | undefined {
  if (typeof event.dataTransfer?.getData !== "function") {
    return undefined;
  }

  return parseSearchResultDragPayload(
    event.dataTransfer.getData(SEARCH_RESULT_DRAG_MIME_TYPE),
  )?.contentId;
}

export function canDropSearchResultOnTag(
  ctx: TagPickerDragOperationsDeps,
  node: TagPickerTreeNode,
  event: React.DragEvent,
): boolean {
  return node.type === "tag" && canDropSearchResultOnTagId(ctx, node.id, event);
}

export function canDropSearchResultOnTagId(
  ctx: TagPickerDragOperationsDeps,
  tagId: string,
  event: React.DragEvent,
): boolean {
  return (
    !ctx.getInputs().readOnly &&
    hasDraggedSearchResult(event) &&
    getTagEntityById(tagId, ctx.getSnapshot()) != null
  );
}

export function canDropSearchResultOnView(
  ctx: TagPickerDragOperationsDeps,
  node: TagPickerTreeNode,
  event: React.DragEvent,
): boolean {
  if (
    node.type !== "view" ||
    ctx.getInputs().readOnly ||
    !hasDraggedSearchResult(event)
  ) {
    return false;
  }

  const view = getViewById(ctx, node.id);
  return view != null && getViewTagIds(view).length > 0;
}

export function canDropSearchResultOnTagOrView(
  ctx: TagPickerDragOperationsDeps,
  node: TagPickerTreeNode,
  event: React.DragEvent,
): boolean {
  return (
    canDropSearchResultOnTag(ctx, node, event) ||
    canDropSearchResultOnView(ctx, node, event)
  );
}

/** The window listeners that follow the Shift key while a tag is dragged; one pair for each picker. */
function getDragKeyHandlers(
  ctx: TagPickerDragOperationsDeps,
): TagPickerDragKeyHandlers {
  ctx.runtime.dragKeyHandlers ??= {
    keyDown: (e: KeyboardEvent) => {
      if (
        e.key === "Shift" &&
        !ctx.getState().isCopying &&
        ctx.getState().draggedItem?.type === "tag"
      ) {
        ctx.setState({ isCopying: true });
      }
    },
    keyUp: (e: KeyboardEvent) => {
      if (e.key === "Shift" && ctx.getState().isCopying) {
        ctx.setState({ isCopying: false });
      }
    },
  };
  return ctx.runtime.dragKeyHandlers;
}
