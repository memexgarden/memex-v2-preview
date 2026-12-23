import type { TagEntity } from "@app/common/features/page-interactions/types";
import { createTagReferenceId } from "@app/common/features/annotations/types";
import type { ResourcePickerRow } from "@/features/core/ui/components/resource-picker/types";
import type { ResourceRowMenuAction } from "@/features/core/ui/components/resource-row";
import type { ViewListItem } from "@app/common/features/views/types";
import {
  cancelRename,
  closeFavoriteAddMenu,
  closeRowMenu,
  openAutoTaggingManagerForTag,
  openFavoriteAddMenu,
  setFavoriteAddMode,
  setFocusedRowId,
  toggleFolderExpansion,
  toggleViewRowExpansion,
} from "./tag-picker-view-state-operations";
import {
  findVisibleNode,
  focusSearch,
  isInMobileEditMode,
  isReadOnly,
  isTagOnlyPicker,
  isTouchMode,
} from "./tag-picker-context-queries";
import { isSpecialTag } from "./tag-picker-selectors";
import { initiateRootFavoriteCreation } from "./tag-picker-favorite-operations";
import {
  cancelNewEntry,
  confirmNewEntry,
  confirmRename,
  removeMemberFromFolder,
  requestDeleteItem,
  requestRemoveMember,
  setEditingTag,
} from "./tag-picker-entry-operations";
import { selectTag, selectView } from "./tag-picker-selection-operations";
import {
  canDropSearchResultOnTagId,
  canDropSearchResultOnTagOrView,
  handleDragEnd,
  handleDragLeave,
  handleDragOver,
  handleDragStart,
  handleSearchResultTagDragOver,
  handleSearchResultTagOrViewDragLeave,
  handleSearchResultTagOrViewDragOver,
} from "./tag-picker-drag-operations";
import {
  handleDrop,
  handleSearchResultTagDrop,
  handleSearchResultTagOrViewDrop,
} from "./tag-picker-drop-operations";
import type { TagPickerOperationContext } from "./tag-picker-operation-context";
import type { TagPickerTreeNode } from "../ui/tag-picker-logic-types";

// Desktop drag and drop of tree rows.
function showDragPreview(
  ctx: Pick<TagPickerOperationContext, "runtime">,
  event: React.DragEvent,
  tagNode: TagPickerTreeNode,
): void {
  const preview = ctx.runtime.dragPreviewElement;
  const title = ctx.runtime.dragPreviewTitleElement;
  const hint = ctx.runtime.dragPreviewHintElement;
  if (preview == null || title == null || hint == null) {
    return;
  }

  preview.style.display = "flex";
  title.innerText = tagNode.name;
  hint.style.display = tagNode.type === "tag" ? "inline" : "none";
  event.dataTransfer.setDragImage(preview, 0, -5);
}

export function startRowDrag(
  ctx: Pick<
    TagPickerOperationContext,
    "deps" | "runtime" | "getState" | "setState" | "getInputs" | "getSnapshot"
  >,
  row: ResourcePickerRow,
  event: React.DragEvent,
): void {
  const tagNode = findVisibleNode(ctx, row.rowId);
  if (!tagNode || isReadOnly(ctx)) {
    return;
  }
  if (isSpecialTag(ctx, tagNode.id) && tagNode.type === "tag") {
    return;
  }
  if (event.dataTransfer) {
    showDragPreview(ctx, event, tagNode);
  }
  handleDragStart(ctx, tagNode);
}

export function endRowDrag(
  ctx: Pick<
    TagPickerOperationContext,
    "deps" | "runtime" | "getState" | "setState" | "getInputs" | "getSnapshot"
  >,
  row: ResourcePickerRow,
  event: React.DragEvent,
): void {
  const tagNode = findVisibleNode(ctx, row.rowId);
  if (!tagNode) {
    return;
  }
  event.stopPropagation();
  if (ctx.runtime.dragPreviewElement) {
    ctx.runtime.dragPreviewElement.style.display = "none";
  }
  if (
    tagNode.type === "create-tag" ||
    tagNode.type === "create-folder" ||
    isReadOnly(ctx)
  ) {
    return;
  }
  handleDragEnd(ctx);
}

export function dragOverRow(
  ctx: Pick<
    TagPickerOperationContext,
    "deps" | "runtime" | "getState" | "setState" | "getInputs" | "getSnapshot"
  >,
  row: ResourcePickerRow,
  event: React.DragEvent,
): void {
  const node = findVisibleNode(ctx, row.rowId);
  if (!node) {
    if (row.type === "tag" && canDropSearchResultOnTagId(ctx, row.id, event)) {
      handleSearchResultTagDragOver(
        ctx,
        {
          rowId: row.rowId,
          tagId: row.id,
          depth: row.depth ?? 0,
        },
        event,
      );
    }
    return;
  }
  if (canDropSearchResultOnTagOrView(ctx, node, event)) {
    handleSearchResultTagOrViewDragOver(ctx, node.rowId, event);
    return;
  }
  if (isSpecialTag(ctx, node.id) && node.type === "folder") {
    return;
  }
  if (
    node.type === "create-tag" ||
    node.type === "create-folder" ||
    isReadOnly(ctx) ||
    isTagOnlyPicker(ctx)
  ) {
    return;
  }
  event.stopPropagation();
  handleDragOver(ctx, node.rowId, event);
}

export function dragLeaveRow(
  ctx: Pick<
    TagPickerOperationContext,
    "deps" | "runtime" | "getState" | "setState" | "getInputs" | "getSnapshot"
  >,
  row: ResourcePickerRow,
): void {
  if (
    ctx.getState().dropTargetRowId === row.rowId &&
    ctx.getState().dropPosition === "inside"
  ) {
    handleSearchResultTagOrViewDragLeave(ctx);
    return;
  }
  const node = findVisibleNode(ctx, row.rowId);
  if (
    !node ||
    node.type === "create-tag" ||
    node.type === "create-folder" ||
    isReadOnly(ctx) ||
    isTagOnlyPicker(ctx)
  ) {
    return;
  }
  handleDragLeave(ctx);
}

export function dropOnRow(
  ctx: Pick<
    TagPickerOperationContext,
    | "deps"
    | "runtime"
    | "queues"
    | "getState"
    | "setState"
    | "getInputs"
    | "getSnapshot"
    | "runQueuedTask"
  >,
  row: ResourcePickerRow,
  event: React.DragEvent,
): void {
  const node = findVisibleNode(ctx, row.rowId);
  if (!node) {
    if (row.type === "tag" && canDropSearchResultOnTagId(ctx, row.id, event)) {
      void handleSearchResultTagDrop(
        ctx,
        {
          rowId: row.rowId,
          tagId: row.id,
        },
        event,
      );
    }
    return;
  }
  if (canDropSearchResultOnTagOrView(ctx, node, event)) {
    void handleSearchResultTagOrViewDrop(ctx, node.rowId, event);
    return;
  }
  if (isSpecialTag(ctx, node.id) && node.type === "folder") {
    return;
  }
  if (
    node.type === "create-tag" ||
    node.type === "create-folder" ||
    isReadOnly(ctx) ||
    isTagOnlyPicker(ctx)
  ) {
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  void handleDrop(ctx, node.rowId, event);
}

export function selectTagRow(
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
  event: React.SyntheticEvent,
  rowId: string,
  tagNode: TagPickerTreeNode,
): void {
  event.stopPropagation();
  if (isInMobileEditMode(ctx)) {
    setFocusedRowId(ctx, rowId);
    return;
  }
  void selectTag(ctx, tagNode);
  focusSearch(ctx);
}

export function selectViewRow(
  ctx: Pick<
    TagPickerOperationContext,
    | "deps"
    | "runtime"
    | "queues"
    | "getState"
    | "setState"
    | "getInputs"
    | "getSnapshot"
    | "runQueuedTask"
  >,
  event: React.SyntheticEvent,
  rowId: string,
  view: ViewListItem,
): void {
  event.stopPropagation();
  if (isInMobileEditMode(ctx)) {
    setFocusedRowId(ctx, rowId);
    return;
  }
  void selectView(ctx, view);
  focusSearch(ctx);
}

/** Shift removes the item from its folder only; otherwise it is deleted. */
export function deleteOrRemoveNode(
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
  event: React.MouseEvent,
  tagNode: TagPickerTreeNode,
): void {
  event.stopPropagation();
  const type = tagNode.type as "tag" | "folder";
  if (event.shiftKey) {
    requestRemoveMember(ctx, {
      id: tagNode.id,
      name: tagNode.name,
      type,
      folderId: tagNode.parent_id,
    });
  } else {
    requestDeleteItem(ctx, {
      id: tagNode.id,
      name: tagNode.name,
      type,
    });
  }
}

export function cancelEntryEdit(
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
  event: React.MouseEvent,
  isNewEntry: boolean,
): void {
  event.stopPropagation();
  if (isNewEntry) {
    cancelNewEntry(ctx);
  } else {
    cancelRename(ctx);
  }
  focusSearch(ctx);
}

export function confirmEntryEdit(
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
  event: React.MouseEvent,
  isNewEntry: boolean,
): void {
  event.stopPropagation();
  if (isNewEntry) {
    void confirmNewEntry(ctx);
  } else {
    void confirmRename(ctx);
  }
  focusSearch(ctx);
}

export function runTagMenuAction(
  ctx: Pick<
    TagPickerOperationContext,
    "getState" | "setState" | "getInputs" | "getSnapshot"
  >,
  tag: TagEntity,
  action: ResourceRowMenuAction,
): void {
  if (action.id === "add-auto-tag-rule") {
    addAutoTagRule(ctx, tag.id);
    return;
  }
  if (action.id !== "add-to-ai") {
    return;
  }
  ctx.getInputs().events.emitDetached({
    type: "dashboardMentionRequested",
    target: "agent-chat",
    contentEntityId: createTagReferenceId(tag.id),
    routing: "last-active-editor",
  });
}

export function runViewMenuAction(
  ctx: Pick<TagPickerOperationContext, "getInputs">,
  view: ViewListItem,
  action: ResourceRowMenuAction,
): void {
  const inputs = ctx.getInputs();
  if (action.id === "add-view-to-ai") {
    if (inputs.onAddViewToAIChat) {
      inputs.onAddViewToAIChat(view);
      return;
    }

    inputs.events.emitDetached({
      type: "dashboardMentionRequested",
      target: "agent-chat",
      contentEntityId: `view:${view.id}`,
      routing: "last-active-editor",
    });
    return;
  }

  if (action.id === "edit-view") {
    inputs.onEditView?.(view);
  }
}

export function runResourcePickerRowMenuAction(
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
  row: ResourcePickerRow,
  action: ResourceRowMenuAction,
): void {
  const inputs = ctx.getInputs();
  if (action.id === "remove-from-favourites") {
    const node = findVisibleNode(ctx, row.rowId);
    if (node != null && (node.type === "tag" || node.type === "view")) {
      void removeMemberFromFolder(ctx, {
        memberId: node.id,
        folderId: node.parent_id,
      }).catch(() => {
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the failure report of a user write must reach the user after the picker closes.
        ctx.getInputs().events.emitDetached({
          type: "showError",
          errorCategory: "red",
          message: "Could not remove the item from favourites.",
        });
      });
      focusSearch(ctx);
    }
    return;
  }
  if (row.type === "view" && row.view != null) {
    runViewMenuAction(ctx, row.view, action);
    return;
  }
  if (action.id === "edit") {
    const node = findVisibleNode(ctx, row.rowId);
    if (node) {
      setEditingTag(ctx, node);
    }
    return;
  }
  if (action.id === "delete" && (row.type === "tag" || row.type === "folder")) {
    requestDeleteItem(ctx, {
      id: row.id,
      name: row.title.toString(),
      type: row.type,
    });
    return;
  }
  if (action.id === "add-auto-tag-rule" && row.type === "tag") {
    addAutoTagRule(ctx, row.id);
    return;
  }
  if (action.id === "add-to-ai" && row.type === "tag") {
    inputs.events.emitDetached({
      type: "dashboardMentionRequested",
      target: "agent-chat",
      contentEntityId: createTagReferenceId(row.id),
      routing: "last-active-editor",
    });
  }
}

export function runRowMenuItem(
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
  event: React.MouseEvent,
  rowMenu: ResourcePickerRow | undefined,
  action: ResourceRowMenuAction,
): void {
  event.stopPropagation();
  closeRowMenu(ctx);
  if (rowMenu != null) {
    runResourcePickerRowMenuAction(ctx, rowMenu, action);
  }
}

export function selectResourcePickerRow(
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
  row: ResourcePickerRow,
): void {
  const tagNode = findVisibleNode(ctx, row.rowId);
  if (isInMobileEditMode(ctx)) {
    setFocusedRowId(ctx, row.rowId);
    return;
  }
  if (row.view != null && tagNode == null) {
    void selectView(ctx, row.view);
    focusSearch(ctx);
    return;
  }
  if (tagNode) {
    void selectTag(ctx, tagNode);
    focusSearch(ctx);
    return;
  }
  if (row.type === "tag") {
    const tagRowNode: TagPickerTreeNode = {
      id: row.id,
      rowId: row.rowId,
      name: row.title,
      type: "tag",
      isExpanded: false,
      depth: row.depth ?? 0,
      parent_id: "",
      position: 0,
    };
    void selectTag(ctx, tagRowNode);
    focusSearch(ctx);
  }
}

export function toggleResourcePickerRowExpansion(
  ctx: Pick<
    TagPickerOperationContext,
    "deps" | "runtime" | "getState" | "setState" | "getInputs" | "getSnapshot"
  >,
  row: ResourcePickerRow,
): void {
  if (row.type === "folder") {
    toggleFolderExpansion(ctx, row.id);
    focusSearch(ctx);
  } else if (row.type === "view") {
    toggleViewRowExpansion(ctx, row.rowId);
  }
}

export function addFolderRowChild(
  ctx: Pick<TagPickerOperationContext, "getState" | "setState" | "getSnapshot">,
  row: ResourcePickerRow,
  target: HTMLElement,
): void {
  openFavoriteAddMenu(ctx, target, row.id);
}

export function leaveRow(
  ctx: Pick<
    TagPickerOperationContext,
    "deps" | "runtime" | "getState" | "setState" | "getInputs" | "getSnapshot"
  >,
  rowId: string,
): void {
  if (!isTouchMode(ctx) && ctx.getState().focusedRowId === rowId) {
    setFocusedRowId(ctx, undefined);
  }
}

export function leaveSearchResultDropRow(
  ctx: Pick<
    TagPickerOperationContext,
    "deps" | "runtime" | "getState" | "setState" | "getInputs" | "getSnapshot"
  >,
  rowId: string,
): void {
  if (
    ctx.getState().dropTargetRowId === rowId &&
    ctx.getState().dropPosition === "inside"
  ) {
    handleSearchResultTagOrViewDragLeave(ctx);
  }
}

export function chooseFavoriteAddMenuItem(
  ctx: Pick<
    TagPickerOperationContext,
    | "deps"
    | "runtime"
    | "queues"
    | "getState"
    | "setState"
    | "getInputs"
    | "getSnapshot"
    | "runQueuedTask"
  >,
  id: "tag" | "folder" | "view",
): void {
  if (id === "tag") {
    setFavoriteAddMode(ctx, "tag");
    focusSearch(ctx);
  } else if (id === "folder") {
    initiateRootFavoriteCreation(ctx, "folder");
  } else {
    setFavoriteAddMode(ctx, "view");
  }
  closeFavoriteAddMenu(ctx);
}

export function openFavoriteAddMenuFromEvent(
  ctx: Pick<TagPickerOperationContext, "getState" | "setState" | "getSnapshot">,
  event: React.MouseEvent,
): void {
  event.stopPropagation();
  const target = event.currentTarget;
  if (target instanceof HTMLElement) {
    openFavoriteAddMenu(ctx, target);
  }
}

export function toggleViewRowExpansionFromEvent(
  ctx: Pick<TagPickerOperationContext, "getState" | "setState" | "getSnapshot">,
  event: React.MouseEvent,
  rowId: string,
): void {
  event.stopPropagation();
  toggleViewRowExpansion(ctx, rowId);
}

export function addAutoTagRule(
  ctx: Pick<
    TagPickerOperationContext,
    "getState" | "setState" | "getInputs" | "getSnapshot"
  >,
  tagId: string,
): void {
  const inputs = ctx.getInputs();
  if (inputs.onAddAutoTagRule) {
    inputs.onAddAutoTagRule(tagId);
    return;
  }
  openAutoTaggingManagerForTag(ctx, tagId);
}
