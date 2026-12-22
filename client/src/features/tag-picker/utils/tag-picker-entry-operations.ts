import {
  pushOrderedItem,
  insertOrderedItemBeforeIndex,
  OrderedItem,
  DEFAULT_SPACE_BETWEEN,
  DEFAULT_KEY,
} from "./item-order";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import {
  getAvailableTagFolders,
  getRootFolderId,
  getTagEntityById,
} from "../ui/tree-model";
import { getVisibleNodes } from "../ui/visible-nodes";
import { cancelRename, expandFolder } from "./tag-picker-view-state-operations";
import { focusSearch } from "./tag-picker-context-queries";
import { isSpecialTag } from "./tag-picker-selectors";
import { setQuery } from "./tag-picker-search-operations";
import {
  assignTagToContentEntities,
  rememberRecentTagIds,
} from "./tag-picker-assignment-operations";
import type { TagPickerOperationContext } from "./tag-picker-operation-context";
import type { TagPickerTreeNode } from "../ui/tag-picker-logic-types";

type TagPickerEntryOperationsDeps = Pick<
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
>;

export function setEditingTag(
  ctx: TagPickerEntryOperationsDeps,
  node: TagPickerTreeNode,
) {
  if (isSpecialTag(ctx, node.id)) {
    return;
  }
  const tag = getTagEntityById(node.id, ctx.getSnapshot());
  const inputs = ctx.getInputs();
  if (tag && inputs.onEditTag) {
    inputs.onEditTag(tag);
    return;
  }
  ctx.setState({
    editingTagId: node.id,
    editingRowId: node.rowId,
    editingTagName: node.name,
  });
}

export async function confirmRename(ctx: TagPickerEntryOperationsDeps) {
  const { editingTagId, editingTagName, editingRowId } = ctx.getState();
  if (
    !editingTagId ||
    !editingTagName?.trim() ||
    isSpecialTag(ctx, editingTagId)
  ) {
    return;
  }

  const visible = getVisibleNodes(ctx.getSnapshot());
  const node = visible.find((n) => n.rowId === editingRowId);
  if (!node) return;

  const type = node.type === "folder" ? "folder" : "tag";

  cancelRename(ctx);

  return ctx.queues.persistence
    .run(() =>
      ctx.deps.globalLogic.plugins.tags.renameTagOrFolder({
        id: editingTagId,
        name: editingTagName,
        type,
      }),
    )
    .catch((error) => {
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: a failed write is logged also when the page has closed.
      ctx.deps.services.logger.error("Tag rename failed", { error });
    });
}

export async function createTagByName(
  ctx: TagPickerEntryOperationsDeps,
  name: string,
  type: "tag" | "folder" = "tag",
  options: {
    insertAtTop?: boolean;
    selectCreatedTag?: boolean;
    parentFolderId?: string;
    addToFavoritesList?: boolean;
  } = {},
) {
  const trimmed = name.trim();
  if (!trimmed) return;

  const signal = ctx.getSignal();
  const tagId = generateUUID();
  const { contentIds: inputContentIds } = ctx.getInputs();
  const contentIds = inputContentIds ? [...inputContentIds] : [];

  return ctx.queues.persistence
    .run(async () => {
      const rootFolderId =
        options.parentFolderId ?? getRootFolderId(ctx.getSnapshot());
      const shouldAddToFavoritesList =
        type === "folder" || options.addToFavoritesList === true;
      if (shouldAddToFavoritesList) {
        expandFolder(ctx, rootFolderId);
      }
      const branchItems: OrderedItem[] = [];
      const previousTagFolders = getAvailableTagFolders(ctx.getSnapshot());
      const rootFolder = previousTagFolders?.[rootFolderId];
      if (shouldAddToFavoritesList && rootFolder) {
        rootFolder.members.forEach((child) => {
          branchItems.push({ id: child.id, key: child.position });
        });
      }
      branchItems.sort((a, b) => a.key - b.key);
      const position = options.insertAtTop
        ? branchItems.length > 0
          ? insertOrderedItemBeforeIndex(
              branchItems,
              tagId,
              0,
              DEFAULT_SPACE_BETWEEN,
            ).create.key
          : DEFAULT_KEY
        : pushOrderedItem(branchItems, tagId, undefined, DEFAULT_SPACE_BETWEEN)
            .create.key;

      const createTagPromise =
        ctx.deps.globalLogic.plugins.tags.createTagOrFolder({
          id: tagId,
          name: trimmed,
          type,
          parent_id: rootFolderId,
          position,
          addToFolder: shouldAddToFavoritesList,
        });

      const assignToContentPromise =
        type === "tag"
          ? assignTagToContentEntities(ctx, tagId, trimmed, contentIds)
          : Promise.resolve();

      const shouldSelectCreatedTag =
        options.selectCreatedTag ?? ctx.getInputs().selectCreatedTags;
      if (
        type === "tag" &&
        contentIds.length === 0 &&
        shouldSelectCreatedTag !== false
      ) {
        ctx.getInputs().onSelect?.({
          id: tagId,
          name: trimmed,
          created_at: Date.now(),
          updated_at: Date.now(),
        });
      }

      const { serverTagIds } = ctx.getState();
      if (
        type === "tag" &&
        serverTagIds != null &&
        !serverTagIds.includes(tagId)
      ) {
        ctx.setState({
          serverTagIds: [tagId, ...serverTagIds],
        });
      }

      if (type === "tag" && contentIds.length > 0) {
        rememberRecentTagIds(ctx, [tagId]);
      }

      const [createdTagId] = await Promise.all([
        createTagPromise,
        assignToContentPromise,
      ]);
      if (!createdTagId) {
        throw new Error("Tag or folder creation did not complete");
      }
      if (signal.aborted) {
        return;
      }
      setQuery(ctx, "");

      if (type === "tag" && options.addToFavoritesList === true) {
        ctx.getInputs().onFavoriteAddComplete?.();
      }
    })
    .catch((error) => {
      // This also logs errors from the queue callback itself.
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: a failed write is logged also when the page has closed.
      ctx.deps.services.logger.error("Tag creation failed", {
        error,
      });
    });
}

export function initiateChildCreation(
  ctx: TagPickerEntryOperationsDeps,
  folderId: string,
  type: "tag" | "folder",
) {
  ctx.setState({
    creatingInFolderId: folderId,
    creatingType: type,
    creatingAtTop: false,
    newEntryName: "",
    editingTagId: "new-entry",
    editingRowId: `${folderId}-new-entry`,
    query: "",
    expandedFolders: {
      ...ctx.getState().expandedFolders,
      [folderId]: true,
    },
    openPlusMenuFolderIds: new Set(),
    focusedRowId: `${folderId}-new-entry`,
  });
}

export function cancelNewEntry(
  ctx: TagPickerEntryOperationsDeps,
  options?: {
    resetQuery?: boolean;
    itemToFocusId?: string;
  },
) {
  ctx.setState({
    creatingInFolderId: undefined,
    creatingType: undefined,
    creatingAtTop: undefined,
    newEntryName: undefined,
    editingTagId: undefined,
    editingRowId: undefined,
  });
  if (options?.resetQuery) {
    setQuery(ctx, "");
  }
  if (options?.itemToFocusId) {
    const visible = getVisibleNodes(ctx.getSnapshot());
    const node = visible.find((n) => n.id === options.itemToFocusId);
    if (node) ctx.setState({ focusedRowId: node.rowId });
  }
}

export async function confirmNewEntry(ctx: TagPickerEntryOperationsDeps) {
  const { creatingInFolderId, creatingType, creatingAtTop, newEntryName } =
    ctx.getState();
  if (!creatingInFolderId || !creatingType || !newEntryName?.trim()) {
    cancelNewEntry(ctx);
    return;
  }

  const trimmed = newEntryName.trim();
  const tagId = generateUUID();
  const { contentIds: inputContentIds } = ctx.getInputs();
  const contentIds = inputContentIds ? [...inputContentIds] : [];

  cancelNewEntry(ctx, { itemToFocusId: tagId });

  return ctx.queues.persistence
    .run(async () => {
      const branchItems: OrderedItem[] = [];
      const previousTagFolders = getAvailableTagFolders(ctx.getSnapshot());
      const parentFolder = previousTagFolders[creatingInFolderId];
      if (parentFolder) {
        parentFolder.members.forEach((child) => {
          branchItems.push({ id: child.id, key: child.position });
        });
      }
      branchItems.sort((a, b) => a.key - b.key);
      const position = creatingAtTop
        ? branchItems.length > 0
          ? insertOrderedItemBeforeIndex(
              branchItems,
              tagId,
              0,
              DEFAULT_SPACE_BETWEEN,
            ).create.key
          : DEFAULT_KEY
        : pushOrderedItem(branchItems, tagId, undefined, DEFAULT_SPACE_BETWEEN)
            .create.key;

      const createTagPromise =
        ctx.deps.globalLogic.plugins.tags.createTagOrFolder({
          id: tagId,
          name: trimmed,
          type: creatingType,
          parent_id: creatingInFolderId,
          position,
        });

      const assignToContentPromise =
        creatingType === "tag"
          ? assignTagToContentEntities(ctx, tagId, trimmed, contentIds)
          : Promise.resolve();

      const { serverTagIds } = ctx.getState();
      if (
        creatingType === "tag" &&
        serverTagIds != null &&
        !serverTagIds.includes(tagId)
      ) {
        ctx.setState({
          serverTagIds: [tagId, ...serverTagIds],
        });
      }

      if (creatingType === "tag" && contentIds.length > 0) {
        rememberRecentTagIds(ctx, [tagId]);
      }

      await Promise.all([createTagPromise, assignToContentPromise]);
    })
    .catch((error) => {
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: a failed write is logged also when the page has closed.
      ctx.deps.services.logger.error("Tag creation in folder failed", {
        error,
      });
    });
}

async function deleteItem(
  ctx: TagPickerEntryOperationsDeps,
  id: string,
  type: "tag" | "folder",
) {
  const requestId = ctx.runtime.latestServerTagSearchRequestId;
  const tagIds = ctx.getState().serverTagIds;
  const tagIndex = type === "tag" ? (tagIds?.indexOf(id) ?? -1) : -1;
  if (tagIds != null && tagIndex >= 0) {
    ctx.setState({
      serverTagIds: tagIds.filter((tagId) => tagId !== id),
    });
  }

  try {
    await ctx.queues.persistence.run(() =>
      ctx.deps.globalLogic.plugins.tags.deleteTagOrFolder({
        id,
        type,
      }),
    );
  } catch (error) {
    const currentTagIds = ctx.getState().serverTagIds;
    if (
      !ctx.getSignal().aborted &&
      requestId === ctx.runtime.latestServerTagSearchRequestId &&
      tagIndex >= 0 &&
      currentTagIds != null &&
      !currentTagIds.includes(id)
    ) {
      ctx.setState({
        serverTagIds: [
          ...currentTagIds.slice(0, tagIndex),
          id,
          ...currentTagIds.slice(tagIndex),
        ],
      });
    }
    throw error;
  }
}

export function requestDeleteItem(
  ctx: TagPickerEntryOperationsDeps,
  item: {
    id: string;
    name: string;
    type: "tag" | "folder";
  },
) {
  if (isSpecialTag(ctx, item.id)) {
    return;
  }
  cancelRename(ctx);
  ctx.setState({
    pendingDeleteItem: item,
    deletePendingItemState: "pristine",
    deletePendingItemError: null,
  });
}

export function cancelPendingDeleteItem(ctx: TagPickerEntryOperationsDeps) {
  if (ctx.getState().deletePendingItemState === "running") {
    return;
  }
  ctx.setState({
    pendingDeleteItem: undefined,
    deletePendingItemState: "pristine",
    deletePendingItemError: null,
  });
}

export function requestRemoveMember(
  ctx: TagPickerEntryOperationsDeps,
  item: {
    id: string;
    name: string;
    type: "tag" | "folder";
    folderId: string;
  },
) {
  cancelRename(ctx);
  ctx.setState({
    pendingDeleteItem: item,
    deletePendingItemState: "pristine",
    deletePendingItemError: null,
  });
}

export async function confirmPendingDeleteItem(
  ctx: TagPickerEntryOperationsDeps,
) {
  const item = ctx.getState().pendingDeleteItem;
  if (!item || ctx.getState().deletePendingItemState === "running") {
    return;
  }

  await ctx.executeTask("deletePendingItem", async () => {
    const { folderId } = item;
    if (folderId != null) {
      await removeMemberFromFolder(ctx, {
        memberId: item.id,
        folderId,
      });
    } else {
      await deleteItem(ctx, item.id, item.type);
    }
    if (ctx.getSignal().aborted) return;
    ctx.setState({ pendingDeleteItem: undefined });
  });
  if (!ctx.getSignal().aborted && ctx.getState().pendingDeleteItem == null) {
    focusSearch(ctx);
  }
}

export function removeMemberFromFolder(
  ctx: TagPickerEntryOperationsDeps,
  params: {
    memberId: string;
    folderId: string;
  },
) {
  return ctx.queues.persistence.run(() =>
    ctx.deps.globalLogic.plugins.tags.removeFolderMember(params),
  );
}
