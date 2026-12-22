import { getRootFolderId } from "../ui/tree-model";
import { expandFolder } from "./tag-picker-view-state-operations";
import { getFavoriteTopPosition } from "./tag-picker-selectors";
import type { TagPickerOperationContext } from "./tag-picker-operation-context";

type TagPickerFavoriteOperationsDeps = Pick<
  TagPickerOperationContext,
  "deps" | "queues" | "getState" | "setState" | "getSnapshot" | "runQueuedTask"
>;

export async function addTagToFavoritesTop(
  ctx: TagPickerFavoriteOperationsDeps,
  tagId: string,
) {
  const targetFolderId =
    ctx.getState().favoriteAddFolderId ?? getRootFolderId(ctx.getSnapshot());
  if (!targetFolderId) {
    return;
  }

  expandFolder(ctx, targetFolderId);
  await ctx.runQueuedTask(ctx.queues.folderMutation, "mutateFolder", () =>
    ctx.deps.globalLogic.plugins.tags.moveTagOrFolder({
      itemId: tagId,
      itemType: "tag",
      newparent_id: targetFolderId,
      newPosition: getFavoriteTopPosition(ctx, tagId, targetFolderId),
      isMove: false,
    }),
  );
}

export async function addViewToFavoritesTop(
  ctx: TagPickerFavoriteOperationsDeps,
  viewId: string,
) {
  const targetFolderId =
    ctx.getState().favoriteAddFolderId ?? getRootFolderId(ctx.getSnapshot());
  const isRootTarget = ctx.getState().favoriteAddFolderId == null;
  if (!targetFolderId) {
    return;
  }

  expandFolder(ctx, targetFolderId);
  await ctx.runQueuedTask(ctx.queues.folderMutation, "mutateFolder", () =>
    ctx.deps.globalLogic.plugins.tags.addViewToFolder({
      folderId: targetFolderId,
      viewId,
      position: isRootTarget
        ? getFavoriteTopPosition(ctx, viewId, targetFolderId)
        : undefined,
    }),
  );
}

export function initiateRootFavoriteCreation(
  ctx: TagPickerFavoriteOperationsDeps,
  type: "folder",
  folderId = ctx.getState().favoriteAddFolderId,
) {
  const targetFolderId = folderId ?? getRootFolderId(ctx.getSnapshot());
  const isRootTarget = folderId == null;
  if (!targetFolderId) {
    return;
  }

  ctx.setState({
    favoriteAddMode: undefined,
    favoriteAddMenuTarget: undefined,
    creatingInFolderId: targetFolderId,
    creatingType: type,
    creatingAtTop: isRootTarget,
    newEntryName: "",
    editingTagId: "new-entry",
    editingRowId: `${targetFolderId}-new-entry`,
    query: "",
    expandedFolders: {
      ...ctx.getState().expandedFolders,
      [targetFolderId]: true,
    },
    openPlusMenuFolderIds: new Set(),
    focusedRowId: `${targetFolderId}-new-entry`,
  });
}
