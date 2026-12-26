import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import { getSelectedTagIds, isAddToContentContext } from "../ui/tree-model";
import { TAG_PICKER_RECENT_TAG_LIMIT } from "../ui/tree-model";
import type { TagPickerOperationContext } from "./tag-picker-operation-context";
import type { TagPickerListMode } from "../ui/tag-picker-logic-types";
import type { ContentEntityTags } from "@/features/page-interactions/logic/types";
import { trackAccount } from "@/features/core/utils/track-account";

type TagPickerAssignmentOperationsDeps = Pick<
  TagPickerOperationContext,
  "deps" | "getState" | "setState" | "getSnapshot" | "saveInOrder"
>;

export function assignTagToContentEntities(
  ctx: TagPickerAssignmentOperationsDeps,
  tagId: string,
  tagName: string | undefined,
  contentIds: string[],
): Effect.Effect<void, unknown> {
  if (contentIds.length === 0) {
    return Effect.void;
  }
  return ctx.saveInOrder(
    "assignTags",
    Effect.forEach(
      contentIds,
      (contentId) =>
        cacheRead(() =>
          ctx.deps.globalLogic.plugins.tags.addTagForContentEntity({
            tagId,
            name: tagName,
            contentId,
          }),
        ),
      { concurrency: "unbounded", discard: true },
    ),
  );
}

/** The failure of a submitted change is reported also when the picker has closed. */
function captureFailure(
  ctx: TagPickerAssignmentOperationsDeps,
  error: unknown,
  context: string,
): void {
  ctx.deps.bgModules.errorHandling.events.emitDetached({
    type: "captureError",
    error,
    options: { context, errorClass: "yellow" },
  });
}

function savePreference(
  ctx: TagPickerAssignmentOperationsDeps,
  context: string,
  save: () => Promise<void>,
): void {
  void runBoundaryEffect(
    ctx
      .saveInOrder("savePreferences", cacheRead(save))
      .pipe(
        Effect.catch((error) =>
          Effect.sync(() => captureFailure(ctx, error, context)),
        ),
      ),
  );
}

/** Keeps the rows where they are while tags get selected and unselected. */
export function freezeListOrder(ctx: TagPickerAssignmentOperationsDeps): void {
  if (ctx.getState().frozenListOrder != null) {
    return;
  }
  ctx.setState({
    frozenListOrder: {
      recentTagIds: ctx.getState().recentTagIds,
      pinnedSelectedTagIds: [...getSelectedTagIds(ctx.getSnapshot())],
    },
  });
}

export function rememberRecentTagIds(
  ctx: TagPickerAssignmentOperationsDeps,
  tagIds: string[],
) {
  if (!isAddToContentContext(ctx.getSnapshot())) {
    return;
  }

  const selectedTagIds = [
    ...new Set(tagIds.filter((tagId) => tagId.trim().length > 0)),
  ];
  if (selectedTagIds.length === 0) {
    return;
  }

  const selectedTagIdSet = new Set(selectedTagIds);
  const recentTagIds = [
    ...selectedTagIds.toReversed(),
    ...ctx
      .getState()
      .recentTagIds.filter((tagId) => !selectedTagIdSet.has(tagId)),
  ].slice(0, TAG_PICKER_RECENT_TAG_LIMIT);

  ctx.setState({ recentTagIds });
  savePreference(ctx, "Failed to persist recent tag IDs", () =>
    ctx.deps.bgModules.tagPicker.setRecentTagIds({ tagIds: recentTagIds }),
  );
}

export function selectListMode(
  ctx: TagPickerAssignmentOperationsDeps,
  listMode: TagPickerListMode,
) {
  setListMode(
    ctx,
    listMode === ctx.getState().listMode
      ? listMode === "lastUsed"
        ? "favourites"
        : "lastUsed"
      : listMode,
  );
}

export function setListMode(
  ctx: TagPickerAssignmentOperationsDeps,
  listMode: TagPickerListMode,
) {
  ctx.setState({ listMode });
  savePreference(ctx, "Failed to persist tag picker mode", () =>
    ctx.deps.bgModules.tagPicker.setListMode({ listMode }),
  );
}

/** The shared cache must match the server after a failed tag write, also when the picker has closed. */
function showStoredTags(
  ctx: TagPickerAssignmentOperationsDeps,
  tagsByContentId: Record<string, ContentEntityTags>,
  failedTagIds: string[],
): void {
  ctx.deps.globalLogic.reconcileContentEntityTagCache(
    tagsByContentId,
    failedTagIds,
  );
}

export function reconcileContentEntityTags(
  ctx: TagPickerAssignmentOperationsDeps,
  { contentIds, tagIds }: { contentIds: string[]; tagIds: string[] },
): Effect.Effect<void> {
  return Effect.suspend(() => {
    const { bgModules, globalLogic } = ctx.deps;
    const isSameAccount = trackAccount(() => globalLogic.state);
    return cacheRead(() =>
      bgModules.pageInteractions.getTagsForContentIds({ contentIds }),
    ).pipe(
      Effect.match({
        onSuccess: (tagsByContentId) => {
          if (isSameAccount()) showStoredTags(ctx, tagsByContentId, tagIds);
        },
        onFailure: (error) => {
          if (isSameAccount())
            captureFailure(
              ctx,
              error,
              "tag-picker:reconcile-content-entity-tags",
            );
        },
      }),
    );
  });
}
