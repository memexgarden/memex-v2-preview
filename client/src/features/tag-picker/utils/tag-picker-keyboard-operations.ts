import { getVisibleNodes } from "../ui/visible-nodes";
import {
  getListKeyboardMove,
  isListKeyboardKey,
  scrollHighlightedRowIntoView,
} from "@/features/core/utils/list-keyboard";
import {
  cancelRename,
  setFocusedRowId,
  setMobileEditMode,
  toggleFolderExpansion,
} from "./tag-picker-view-state-operations";
import { isMobileFullscreen, navigate } from "./tag-picker-context-queries";
import { getSelectedNode } from "./tag-picker-selectors";
import { applyTypedSearch } from "./tag-picker-search-operations";
import {
  cancelNewEntry,
  confirmNewEntry,
  confirmRename,
  createTagByName,
} from "./tag-picker-entry-operations";
import { selectTag } from "./tag-picker-selection-operations";
import type { TagPickerOperationContext } from "./tag-picker-operation-context";

export function handleKeyboardEvent(
  ctx: Pick<
    TagPickerOperationContext,
    | "deps"
    | "runtime"
    | "queues"
    | "getSignal"
    | "getState"
    | "setState"
    | "getInputs"
    | "getSnapshot"
    | "runQueuedTask"
    | "executeTask"
  >,
  event: React.KeyboardEvent<HTMLInputElement>,
): boolean {
  const { key } = event;
  event.stopPropagation?.();

  // These keys act on the list, so it must match the typed text first. Other keys must not wait for the filter.
  if (key === "Enter" || isListKeyboardKey(key)) {
    applyTypedSearch(ctx);
  }

  if (ctx.getState().creatingInFolderId) {
    if (key === "Escape") {
      event.preventDefault?.();
      event.stopPropagation?.();
      cancelNewEntry(ctx);
      return true;
    }
    if (key === "Enter") {
      event.preventDefault?.();
      event.stopPropagation?.();
      confirmNewEntry(ctx);
      return true;
    }
    return false;
  }

  if (ctx.getState().editingTagId) {
    if (key === "Escape") {
      event.preventDefault?.();
      event.stopPropagation?.();
      cancelRename(ctx);
      return true;
    }
    if (key === "Enter") {
      event.preventDefault?.();
      event.stopPropagation?.();
      confirmRename(ctx);
      return true;
    }
    return false;
  }

  if (key === "Escape" || key === "Enter") {
    event.preventDefault?.();
    event.stopPropagation?.();
  }

  if (key === "Escape") {
    closePopout(ctx);
    return true;
  }

  if (isListKeyboardKey(key)) {
    const visible = getVisibleNodes(ctx.getSnapshot());
    const rowIdByNodeId = new Map(visible.map((node) => [node.id, node.rowId]));
    const move = getListKeyboardMove(
      key,
      visible.map((node) => ({
        rowId: node.rowId,
        parentRowId:
          node.parent_id != null
            ? rowIdByNodeId.get(node.parent_id)
            : undefined,
        expanded: node.type === "folder" ? node.isExpanded : undefined,
      })),
      ctx.getState().focusedRowId,
    );
    if (move == null) {
      return false;
    }
    event.preventDefault?.();
    event.stopPropagation?.();
    if (move.type === "highlight") {
      setFocusedRowId(ctx, move.rowId);
      scrollHighlightedRowIntoView(ctx.runtime.tagListElement, move.rowId);
    } else {
      const node = visible.find((n) => n.rowId === move.rowId);
      if (node != null) {
        toggleFolderExpansion(ctx, node.id);
      }
    }
    navigate(ctx, key);
    return true;
  }

  if (key === "Enter") {
    if (ctx.getInputs().readOnly) {
      const selectedNode = getSelectedNode(ctx);
      if (selectedNode) {
        selectTag(ctx, selectedNode);
      }
      return true;
    }
    if (event.metaKey || event.ctrlKey) {
      createTagByName(ctx, ctx.getState().query, "folder");
      return true;
    }

    const selectedNode = getSelectedNode(ctx);
    if (selectedNode) {
      selectTag(ctx, selectedNode);
    } else if (ctx.getState().query.trim().length > 0) {
      createTagByName(ctx, ctx.getState().query, "tag", {
        insertAtTop:
          ctx.getState().favoriteAddMode === "tag" &&
          ctx.getState().favoriteAddFolderId == null,
        parentFolderId: ctx.getState().favoriteAddFolderId,
        selectCreatedTag: ctx.getState().favoriteAddMode !== "tag",
        addToFavoritesList: ctx.getState().favoriteAddMode === "tag",
      });
    }
    return true;
  }

  return false;
}

/**
 * Escape and the popout's close control leave mobile edit mode, cancel
 * an open entry, or else close the picker.
 */
export function closePopout(
  ctx: Pick<
    TagPickerOperationContext,
    | "deps"
    | "runtime"
    | "queues"
    | "getSignal"
    | "getState"
    | "setState"
    | "getInputs"
    | "getSnapshot"
    | "runQueuedTask"
    | "executeTask"
  >,
): void {
  if (isMobileFullscreen(ctx) && ctx.getState().isMobileEditMode) {
    setMobileEditMode(ctx, false);
  } else if (ctx.getState().editingTagId === "new-entry") {
    cancelNewEntry(ctx);
  } else if (ctx.getState().editingTagId) {
    cancelRename(ctx);
  } else {
    ctx.getInputs().onEscape?.();
  }
}
