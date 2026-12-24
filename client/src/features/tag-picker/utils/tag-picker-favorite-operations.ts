import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import { getRootFolderId } from "../ui/tree-model";
import { expandFolder } from "./tag-picker-view-state-operations";
import { getFavoriteTopPosition } from "./tag-picker-selectors";
import type { TagPickerOperationContext } from "./tag-picker-operation-context";

type TagPickerFavoriteOperationsDeps = Pick<
  TagPickerOperationContext,
  "deps" | "getState" | "setState" | "getSnapshot" | "saveInOrder"
>;

export function addTagToFavoritesTop(
  ctx: TagPickerFavoriteOperationsDeps,
  tagId: string,
): Effect.Effect<void, unknown> {
  const targetFolderId =
    ctx.getState().favoriteAddFolderId ?? getRootFolderId(ctx.getSnapshot());
  if (!targetFolderId) {
    return Effect.void;
  }

  return Effect.suspend(() => {
    expandFolder(ctx, targetFolderId);
    return ctx.saveInOrder(
      "mutateFolder",
      cacheRead(() =>
        ctx.deps.globalLogic.plugins.tags.moveTagOrFolder({
          itemId: tagId,
          itemType: "tag",
          newparent_id: targetFolderId,
          newPosition: getFavoriteTopPosition(ctx, tagId, targetFolderId),
          isMove: false,
        }),
      ),
    );
  });
}

export async function addViewToFavoritesTop(
  ctx: TagPickerFavoriteOperationsDeps,
  viewId: string,
): Promise<void> {
  const targetFolderId =
    ctx.getState().favoriteAddFolderId ?? getRootFolderId(ctx.getSnapshot());
  const isRootTarget = ctx.getState().favoriteAddFolderId == null;
  if (!targetFolderId) {
    return;
  }

  expandFolder(ctx, targetFolderId);
  await runBoundaryEffect(
    ctx.saveInOrder(
      "mutateFolder",
      cacheRead(() =>
        ctx.deps.globalLogic.plugins.tags.addViewToFolder({
          folderId: targetFolderId,
          viewId,
          position: isRootTarget
            ? getFavoriteTopPosition(ctx, viewId, targetFolderId)
            : undefined,
        }),
      ),
    ),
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
