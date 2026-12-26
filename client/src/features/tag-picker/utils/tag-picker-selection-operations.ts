import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { cacheRead } from "@/features/core/utils/cache-read";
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
import { trackAccount } from "@/features/core/utils/track-account";

type TagPickerSelectionOperationsDeps = Pick<
  TagPickerOperationContext,
  "deps" | "getState" | "setState" | "getInputs" | "getSnapshot" | "saveInOrder"
>;

/** Saves tag changes that the cache already shows. A failure reads the tags again. */
function saveShownTags(
  ctx: TagPickerSelectionOperationsDeps,
  params: {
    contentIds: string[];
    tagIds: string[];
    /** Reports its own failure. */
    save: (tag: { contentId: string; tagId: string }) => Promise<void>;
  },
): Promise<void> {
  const { contentIds, tagIds, save } = params;
  return runBoundaryEffect(
    ctx
      .saveInOrder(
        "persist",
        Effect.suspend(() => {
          const isSameAccount = trackAccount(() => ctx.deps.globalLogic.state);
          return Effect.gen(function* () {
            for (const contentId of contentIds) {
              for (const tagId of tagIds) {
                if (!isSameAccount()) return;
                yield* cacheRead(() => save({ contentId, tagId }));
              }
            }
          }).pipe(
            Effect.tapError(() =>
              isSameAccount()
                ? reconcileContentEntityTags(ctx, { contentIds, tagIds })
                : Effect.void,
            ),
          );
        }),
      )
      .pipe(Effect.ignore),
  );
}

export async function selectTagIds(
  ctx: TagPickerSelectionOperationsDeps,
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

  return saveShownTags(ctx, {
    contentIds,
    tagIds: uniqueTagIds,
    save: (tag) =>
      ctx.deps.globalLogic.plugins.tags.persistTagForContentEntity(tag),
  });
}

export async function selectView(
  ctx: TagPickerSelectionOperationsDeps,
  view: ViewListItem,
) {
  const inputs = ctx.getInputs();
  if (inputs.onSelectViewId) {
    return inputs.onSelectViewId(view.id);
  }

  return selectTagIds(ctx, getViewTagIds(view));
}

export async function selectViewById(
  ctx: TagPickerSelectionOperationsDeps,
  viewId: string,
) {
  const view = getViewById(ctx, viewId);
  if (!view) {
    return;
  }
  return selectView(ctx, view);
}

export async function selectTag(
  ctx: Pick<
    TagPickerOperationContext,
    | "deps"
    | "runtime"
    | "getSignal"
    | "getState"
    | "setState"
    | "getInputs"
    | "getSnapshot"
    | "saveInOrder"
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
      const isSameAccount = trackAccount(() => ctx.deps.globalLogic.state);
      return runBoundaryEffect(
        addTagToFavoritesTop(ctx, tagNode.id).pipe(
          Effect.andThen(
            Effect.sync(() => {
              if (signal.aborted || !isSameAccount()) return;
              setQuery(ctx, "");
              ctx.getInputs().onFavoriteAddComplete?.();
            }),
          ),
        ),
      );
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

  return getSelectedTagIds(ctx.getSnapshot()).has(tagNode.id)
    ? unSelectTag(ctx, tagNode)
    : selectTagIds(ctx, [tagNode.id]);
}

export async function unSelectTag(
  ctx: TagPickerSelectionOperationsDeps,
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

  return saveShownTags(ctx, {
    contentIds,
    tagIds: [tagNode.id],
    save: (tag) =>
      ctx.deps.globalLogic.plugins.tags.persistTagRemovalForContentEntity(tag),
  });
}
