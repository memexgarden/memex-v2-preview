import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import {
  pushOrderedItem,
  insertOrderedItemBeforeIndex,
  OrderedItem,
  DEFAULT_SPACE_BETWEEN,
} from "./item-order";
import type { FolderMemberDragPayload } from "../types";
import type { FolderMemberType } from "@app/common/features/tag-picker/types";
import {
  getAvailableTagFolders,
  getRootFolderId,
  getViewTagIds,
  getTagEntityById,
} from "../ui/tree-model";
import { getVisibleNodes } from "../ui/visible-nodes";
import { toggleFolderExpansion } from "./tag-picker-view-state-operations";
import { isReorderingDisabled } from "./tag-picker-context-queries";
import { getViewById, isSpecialTag } from "./tag-picker-selectors";
import { assignTagToContentEntities } from "./tag-picker-assignment-operations";
import {
  canDropSearchResultOnTagId,
  canDropSearchResultOnTagOrView,
  getDraggedFolderMemberPayload,
  getDraggedSearchResultContentId,
  handleDragEnd,
} from "./tag-picker-drag-operations";
import type { TagPickerOperationContext } from "./tag-picker-operation-context";

type TagPickerDropOperationsDeps = Pick<
  TagPickerOperationContext,
  | "deps"
  | "runtime"
  | "getState"
  | "setState"
  | "getInputs"
  | "getSnapshot"
  | "saveInOrder"
>;

function addDraggedFolderMemberToFolder(
  ctx: TagPickerDropOperationsDeps,
  payload: FolderMemberDragPayload,
  folderId: string,
): Promise<void> {
  return runBoundaryEffect(
    ctx.saveInOrder(
      "mutateFolder",
      cacheRead(() =>
        ctx.deps.globalLogic.plugins.tags.addViewToFolder({
          folderId,
          viewId: payload.viewId,
        }),
      ),
    ),
  );
}

export async function handleListDrop(
  ctx: TagPickerDropOperationsDeps,
  event: React.DragEvent,
) {
  if (isReorderingDisabled(ctx)) {
    return;
  }

  event.preventDefault();
  const draggedFolderMemberPayload = getDraggedFolderMemberPayload(event);
  if (draggedFolderMemberPayload) {
    const targetNode = ctx.getState().dropTargetRowId
      ? getVisibleNodes(ctx.getSnapshot()).find(
          (node) => node.rowId === ctx.getState().dropTargetRowId,
        )
      : undefined;
    const targetFolderId =
      targetNode?.type === "folder"
        ? targetNode.id
        : (targetNode?.parent_id ?? getRootFolderId(ctx.getSnapshot()));
    handleDragEnd(ctx);
    return addDraggedFolderMemberToFolder(
      ctx,
      draggedFolderMemberPayload,
      targetFolderId,
    );
  }

  const { dropTargetRowId } = ctx.getState();
  if (dropTargetRowId) {
    const targetNode = getVisibleNodes(ctx.getSnapshot()).find(
      (node) => node.rowId === dropTargetRowId,
    );
    if (targetNode && isSpecialTag(ctx, targetNode.id)) {
      return;
    }
    return handleDrop(ctx, dropTargetRowId, event);
  }
}

export async function handleSearchResultTagOrViewDrop(
  ctx: TagPickerDropOperationsDeps,
  rowId: string,
  event: React.DragEvent,
) {
  const visible = getVisibleNodes(ctx.getSnapshot());
  const node = visible.find((n) => n.rowId === rowId);
  if (!node || !canDropSearchResultOnTagOrView(ctx, node, event)) {
    return;
  }

  const contentId = getDraggedSearchResultContentId(event);
  if (!contentId) {
    handleDragEnd(ctx);
    return;
  }

  event.preventDefault();
  event.stopPropagation();
  handleDragEnd(ctx);

  if (node.type === "view") {
    const view = getViewById(ctx, node.id);
    const tagIds = view ? getViewTagIds(view) : [];
    if (tagIds.length === 0) {
      return;
    }

    const inputs = ctx.getInputs();
    if (inputs.onDropSearchResultOnTags) {
      return inputs.onDropSearchResultOnTags({
        contentId,
        tagIds,
        viewId: node.id,
      });
    }

    return runBoundaryEffect(
      Effect.forEach(
        tagIds,
        (tagId) =>
          assignTagToContentEntities(
            ctx,
            tagId,
            getTagEntityById(tagId, ctx.getSnapshot())?.name,
            [contentId],
          ),
        { concurrency: "unbounded", discard: true },
      ),
    );
  }

  const tag = getTagEntityById(node.id, ctx.getSnapshot());
  if (!tag) {
    return;
  }

  return dropSearchResultOnTag(ctx, contentId, tag.id);
}

export async function handleSearchResultTagDrop(
  ctx: TagPickerDropOperationsDeps,
  params: { rowId: string; tagId: string },
  event: React.DragEvent,
) {
  if (!canDropSearchResultOnTagId(ctx, params.tagId, event)) {
    return;
  }

  const contentId = getDraggedSearchResultContentId(event);
  if (!contentId) {
    handleDragEnd(ctx);
    return;
  }

  event.preventDefault();
  event.stopPropagation();
  handleDragEnd(ctx);

  return dropSearchResultOnTag(ctx, contentId, params.tagId);
}

async function dropSearchResultOnTag(
  ctx: TagPickerDropOperationsDeps,
  contentId: string,
  tagId: string,
) {
  const tag = getTagEntityById(tagId, ctx.getSnapshot());
  if (!tag) {
    return;
  }

  const inputs = ctx.getInputs();
  if (inputs.onDropSearchResultOnTag) {
    return inputs.onDropSearchResultOnTag({
      contentId,
      tagId: tag.id,
      tagName: tag.name,
    });
  }

  return runBoundaryEffect(
    assignTagToContentEntities(ctx, tag.id, tag.name, [contentId]),
  );
}

export async function handleDrop(
  ctx: TagPickerDropOperationsDeps,
  targetRowId: string,
  event?: React.DragEvent,
) {
  if (isReorderingDisabled(ctx)) {
    handleDragEnd(ctx);
    return;
  }

  const { draggedItem, dropPosition, dropDepth, isCopying } = ctx.getState();
  const draggedFolderMemberPayload = event
    ? getDraggedFolderMemberPayload(event)
    : undefined;
  if (!dropPosition) return;

  if (ctx.runtime.dragOpenTimeout) {
    clearTimeout(ctx.runtime.dragOpenTimeout);
    ctx.runtime.dragOpenTimeout = undefined;
  }

  if (draggedFolderMemberPayload) {
    const visible = getVisibleNodes(ctx.getSnapshot());
    const targetNode = visible.find((n) => n.rowId === targetRowId);
    handleDragEnd(ctx);
    if (!targetNode) return;
    return addDraggedFolderMemberToFolder(
      ctx,
      draggedFolderMemberPayload,
      targetNode.type === "folder" ? targetNode.id : targetNode.parent_id,
    );
  }

  if (!draggedItem) return;
  if (
    draggedItem.type === "create-tag" ||
    draggedItem.type === "create-folder"
  ) {
    return;
  }
  const draggedItemType: FolderMemberType = draggedItem.type;

  const move = Effect.gen(function* () {
    const visible = getVisibleNodes(ctx.getSnapshot());
    const targetNode = visible.find((n) => n.rowId === targetRowId);
    if (!targetNode) return;

    if (isAncestor(ctx, draggedItem.id, targetRowId)) {
      handleDragEnd(ctx);
      return;
    }

    let newparent_id: string | undefined;
    let newPosition: number;
    let relativeToNodeId = targetNode.id;

    if (dropPosition === "inside") {
      newparent_id = targetNode.id;
    } else {
      if (dropDepth !== undefined && dropDepth > targetNode.depth) {
        if (dropPosition === "after") {
          newparent_id = targetNode.id;
        } else {
          const nodeIndex = visible.findIndex((n) => n.rowId === targetRowId);
          let foundparent_id: string | undefined;
          for (let i = nodeIndex - 1; i >= 0; i--) {
            const n = visible[i];
            if (n.depth === dropDepth - 1 && n.type === "folder") {
              foundparent_id = n.id;
              break;
            }
          }
          newparent_id = foundparent_id ?? targetNode.parent_id;
        }
      } else if (dropDepth !== undefined && dropDepth < targetNode.depth) {
        let current = targetNode;
        while (current.depth > dropDepth) {
          const parentNode = visible.find((n) => n.id === current.parent_id);
          if (!parentNode) break;
          current = parentNode;
        }
        newparent_id = current.parent_id;
        relativeToNodeId = current.id;
      } else {
        newparent_id = targetNode.parent_id;
      }
    }

    const branchItems: OrderedItem[] = [];
    const rootFolderId = getRootFolderId(ctx.getSnapshot());
    const tagFolders = getAvailableTagFolders(ctx.getSnapshot());
    const parentFolder = tagFolders?.[newparent_id ?? rootFolderId];
    if (parentFolder) {
      parentFolder.members.forEach((child) => {
        if (child.id !== draggedItem.id) {
          branchItems.push({ id: child.id, key: child.position });
        }
      });
    }
    branchItems.sort((a, b) => a.key - b.key);

    if (
      dropPosition === "inside" ||
      (dropPosition === "after" && dropDepth! > targetNode.depth)
    ) {
      newPosition = pushOrderedItem(
        branchItems,
        draggedItem.id,
        undefined,
        DEFAULT_SPACE_BETWEEN,
      ).create.key;
    } else {
      let targetIndex = branchItems.findIndex(
        (item) => item.id === relativeToNodeId,
      );
      if (dropPosition === "after") {
        targetIndex += 1;
      }

      // The target row can be below the last member of the new parent.
      if (targetIndex < 0 || targetIndex >= branchItems.length) {
        newPosition = pushOrderedItem(
          branchItems,
          draggedItem.id,
          undefined,
          DEFAULT_SPACE_BETWEEN,
        ).create.key;
      } else {
        newPosition = insertOrderedItemBeforeIndex(
          branchItems,
          draggedItem.id,
          targetIndex,
        ).create.key;
      }
    }

    yield* cacheRead(() =>
      ctx.deps.globalLogic.plugins.tags.moveTagOrFolder({
        itemId: draggedItem.id,
        newparent_id,
        newPosition,
        oldparent_id: draggedItem.parent_id,
        itemType: draggedItemType,
        isMove: draggedItemType === "tag" ? isCopying === false : true,
      }),
    );

    if (
      isCopying &&
      newparent_id &&
      !ctx.getState().expandedFolders[newparent_id]
    ) {
      toggleFolderExpansion(ctx, newparent_id);
    }
  });

  const moving = runBoundaryEffect(ctx.saveInOrder("mutateTree", move));
  handleDragEnd(ctx);
  return moving;
}

function isAncestor(
  ctx: TagPickerDropOperationsDeps,
  draggedId: string,
  targetRowId: string,
): boolean {
  const visible = getVisibleNodes(ctx.getSnapshot());
  const targetNode = visible.find((n) => n.rowId === targetRowId);
  if (!targetNode) return false;
  if (draggedId === targetNode.id) return true;
  if (!targetNode.parent_id) return false;

  const targetIndex = visible.findIndex((n) => n.rowId === targetRowId);
  for (let i = targetIndex - 1; i >= 0; i--) {
    const node = visible[i];
    if (node.id === targetNode.parent_id && node.depth < targetNode.depth) {
      return isAncestor(ctx, draggedId, node.rowId);
    }
  }

  return false;
}
