import type { ViewListItem } from "@app/common/features/views/types";
import {
  getViewTagIds,
  getTagEntityById,
  getSelectedTagIds,
} from "../ui/tree-model";
import { toggleFolderExpansion } from "./tag-picker-view-state-operations";
import { getViewById } from "./tag-picker-selectors";
import { setQuery } from "./tag-picker-search-operations";
import {
  freezeListOrder,
  reconcileContentEntityTags,
  rememberRecentTagIds,
} from "./tag-picker-assignment-operations";
import { addTagToFavoritesTop } from "./tag-picker-favorite-operations";
import { createTagByName } from "./tag-picker-entry-operations";
import type { TagPickerOperationContext } from "./tag-picker-operation-context";
import type { TagPickerTreeNode } from "../ui/tag-picker-logic-types";

export async function selectTagIds(
  ctx: Pick<
    TagPickerOperationContext,
    | "deps"
    | "queues"
    | "getState"
    | "setState"
    | "getInputs"
    | "getSnapshot"
    | "runQueuedTask"
  >,
  tagIds: string[],
) {
  const uniqueTagIds = [...new Set(tagIds)];
  if (uniqueTagIds.length === 0) {
    return;
  }

  if (
    !ctx.getInputs().contentIds?.length &&
    (ctx.getInputs().displayContext === "editor" ||
      ctx.getInputs().displayContext === "editorFooter" ||
      ctx.getInputs().displayContext === "searchFilters")
  ) {
    for (const tagId of uniqueTagIds) {
      const tag = getTagEntityById(tagId, ctx.getSnapshot());
      if (tag) {
        ctx.getInputs().onSelect?.(tag);
      }
    }
    return;
  }

  const contentIds = ctx.getInputs().contentIds ?? [];
  freezeListOrder(ctx);
  let didChange = false;
  for (const contentId of contentIds) {
    for (const tagId of uniqueTagIds) {
      const cacheResult =
        ctx.deps.globalLogic.plugins.tags.applyTagToContentEntityCache({
          contentId,
          tagId,
        });
      if (!cacheResult.allowed) {
        return;
      }
      didChange = cacheResult.didChange || didChange;
    }
  }
  if (!didChange) {
    return;
  }
  rememberRecentTagIds(ctx, uniqueTagIds);

  return ctx.queues.persistence
    .run(async () => {
      for (const contentId of contentIds) {
        for (const tagId of uniqueTagIds) {
          try {
            // oxlint-disable-next-line architecture/logic-signal -- Rule W: the tag write must finish also when the page has closed.
            await ctx.deps.globalLogic.plugins.tags.persistTagForContentEntity({
              tagId,
              contentId,
            });
          } catch (error) {
            // oxlint-disable-next-line architecture/logic-signal -- Rule W: a failed write is logged also when the page has closed.
            ctx.deps.services.logger.warn(
              "Tag assignment failed, reconciling...",
              { error },
            );
            await reconcileContentEntityTags(ctx, contentIds);
            throw error;
          }
        }
      }
    })
    .catch((error) =>
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: a failed write is logged also when the page has closed.
      ctx.deps.services.logger.warn("Failed to assign tags", {
        error,
      }),
    );
}

export async function selectView(
  ctx: Pick<
    TagPickerOperationContext,
    | "deps"
    | "queues"
    | "getState"
    | "setState"
    | "getInputs"
    | "getSnapshot"
    | "runQueuedTask"
  >,
  view: ViewListItem,
) {
  const inputs = ctx.getInputs();
  if (inputs.onSelectViewId) {
    await inputs.onSelectViewId(view.id);
    return;
  }

  await selectTagIds(ctx, getViewTagIds(view));
}

export async function selectViewById(
  ctx: Pick<
    TagPickerOperationContext,
    | "deps"
    | "queues"
    | "getState"
    | "setState"
    | "getInputs"
    | "getSnapshot"
    | "runQueuedTask"
  >,
  viewId: string,
) {
  const view = getViewById(ctx, viewId);
  if (!view) {
    return;
  }
  await selectView(ctx, view);
}

export async function selectTag(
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
  tagNode: TagPickerTreeNode,
) {
  if (ctx.getState().favoriteAddMode === "tag") {
    if (tagNode.type === "create-tag") {
      return createTagByName(ctx, tagNode.name, "tag", {
        insertAtTop: ctx.getState().favoriteAddFolderId == null,
        parentFolderId: ctx.getState().favoriteAddFolderId,
        selectCreatedTag: false,
        addToFavoritesList: true,
      });
    }
    if (tagNode.type === "tag") {
      const signal = ctx.getSignal();
      await addTagToFavoritesTop(ctx, tagNode.id);
      if (signal.aborted) {
        return;
      }
      setQuery(ctx, "");
      ctx.getInputs().onFavoriteAddComplete?.();
      return;
    }
  }

  if (tagNode.type === "create-tag") {
    return createTagByName(ctx, tagNode.name, "tag");
  }
  if (tagNode.type === "create-folder") {
    return createTagByName(ctx, tagNode.name, "folder");
  }
  if (tagNode.type === "folder") {
    toggleFolderExpansion(ctx, tagNode.id);
    return;
  }
  if (tagNode.type === "view") {
    return selectViewById(ctx, tagNode.id);
  }

  if (
    !ctx.getInputs().contentIds?.length &&
    (ctx.getInputs().displayContext === "editor" ||
      ctx.getInputs().displayContext === "editorFooter" ||
      ctx.getInputs().displayContext === "searchFilters")
  ) {
    const tag = getTagEntityById(tagNode.id, ctx.getSnapshot());
    if (tag) ctx.getInputs().onSelect?.(tag);
    return;
  }

  if (getSelectedTagIds(ctx.getSnapshot()).has(tagNode.id)) {
    return unSelectTag(ctx, tagNode);
  }

  const contentIds = ctx.getInputs().contentIds ?? [];
  freezeListOrder(ctx);
  let didChange = false;
  for (const contentId of contentIds) {
    const cacheResult =
      ctx.deps.globalLogic.plugins.tags.applyTagToContentEntityCache({
        contentId,
        tagId: tagNode.id,
      });
    if (!cacheResult.allowed) {
      return;
    }
    didChange = cacheResult.didChange || didChange;
  }
  if (!didChange) {
    return;
  }
  rememberRecentTagIds(ctx, [tagNode.id]);

  return ctx.queues.persistence
    .run(async () => {
      for (const contentId of contentIds) {
        try {
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the tag write must finish also when the page has closed.
          await ctx.deps.globalLogic.plugins.tags.persistTagForContentEntity({
            tagId: tagNode.id,
            contentId,
          });
        } catch (error) {
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: a failed write is logged also when the page has closed.
          ctx.deps.services.logger.warn(
            "Tag assignment failed, reconciling...",
            { error },
          );
          await reconcileContentEntityTags(ctx, contentIds);
          throw error;
        }
      }
    })
    .catch((error) =>
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: a failed write is logged also when the page has closed.
      ctx.deps.services.logger.warn("Failed to assign tag", {
        error,
      }),
    );
}

export async function unSelectTag(
  ctx: Pick<
    TagPickerOperationContext,
    | "deps"
    | "queues"
    | "getState"
    | "setState"
    | "getInputs"
    | "getSnapshot"
    | "runQueuedTask"
  >,
  tagNode: TagPickerTreeNode,
) {
  if (tagNode.type === "folder") return;

  if (
    !ctx.getInputs().contentIds?.length &&
    (ctx.getInputs().displayContext === "editor" ||
      ctx.getInputs().displayContext === "editorFooter" ||
      ctx.getInputs().displayContext === "searchFilters")
  ) {
    const tag = getTagEntityById(tagNode.id, ctx.getSnapshot());
    if (tag) ctx.getInputs().onSelect?.(tag);
    return;
  }

  const contentIds = ctx.getInputs().contentIds ?? [];
  freezeListOrder(ctx);
  let didChange = false;
  for (const contentId of contentIds) {
    didChange =
      ctx.deps.globalLogic.plugins.tags.removeTagFromContentEntityCache({
        contentId,
        tagId: tagNode.id,
        emitCurrentContentEntityUpdated: true,
      }) || didChange;
  }
  if (!didChange) {
    return;
  }

  return ctx.queues.persistence
    .run(async () => {
      for (const contentId of contentIds) {
        try {
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: the tag removal must finish also when the page has closed.
          await ctx.deps.globalLogic.plugins.tags.persistTagRemovalForContentEntity(
            {
              tagId: tagNode.id,
              contentId,
            },
          );
        } catch (error) {
          // oxlint-disable-next-line architecture/logic-signal -- Rule W: a failed write is logged also when the page has closed.
          ctx.deps.services.logger.warn("Tag removal failed, reconciling...", {
            error,
          });
          await reconcileContentEntityTags(ctx, contentIds);
          throw error;
        }
      }
    })
    .catch((error) =>
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: a failed write is logged also when the page has closed.
      ctx.deps.services.logger.warn("Failed to unselect tag", {
        error,
      }),
    );
}
