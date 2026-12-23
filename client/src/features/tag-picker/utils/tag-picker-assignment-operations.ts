import { getSelectedTagIds, isAddToContentContext } from "../ui/tree-model";
import { TAG_PICKER_RECENT_TAG_LIMIT } from "../ui/tree-model";
import type { TagPickerOperationContext } from "./tag-picker-operation-context";
import type { TagPickerListMode } from "../ui/tag-picker-logic-types";

type TagPickerAssignmentOperationsDeps = Pick<
  TagPickerOperationContext,
  "deps" | "queues" | "getState" | "setState" | "getSnapshot" | "runQueuedTask"
>;

export async function assignTagToContentEntities(
  ctx: TagPickerAssignmentOperationsDeps,
  tagId: string,
  tagName: string | undefined,
  contentIds: string[],
): Promise<void> {
  if (contentIds.length === 0) {
    return;
  }
  await ctx.runQueuedTask(ctx.queues.assignment, "assignTags", async () => {
    await Promise.all(
      contentIds.map((contentId) =>
        ctx.deps.globalLogic.plugins.tags.addTagForContentEntity({
          tagId,
          name: tagName,
          contentId,
        }),
      ),
    );
  });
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
  void ctx
    .runQueuedTask(ctx.queues.preferencesSave, "savePreferences", () =>
      ctx.deps.bgModules.tagPicker.setRecentTagIds({
        tagIds: recentTagIds,
      }),
    )
    .catch((error) =>
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: a failed preference save is logged also when the page has closed.
      ctx.deps.services.logger.warn("Failed to persist recent tag IDs", {
        error,
      }),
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
  void ctx
    .runQueuedTask(ctx.queues.preferencesSave, "savePreferences", () =>
      ctx.deps.bgModules.tagPicker.setListMode({ listMode }),
    )
    .catch((error) =>
      // oxlint-disable-next-line architecture/logic-signal -- Rule W: a failed preference save is logged also when the page has closed.
      ctx.deps.services.logger.warn("Failed to persist tag picker mode", {
        error,
      }),
    );
}

export async function reconcileContentEntityTags(
  ctx: TagPickerAssignmentOperationsDeps,
  contentIds: string[],
) {
  if (contentIds.length === 0) {
    return;
  }

  try {
    const tagsByContentId =
      await ctx.deps.bgModules.pageInteractions.getTagsForContentIds({
        contentIds,
      });

    // oxlint-disable-next-line architecture/logic-signal -- Rule W: the shared cache must match the server after a failed tag write, also when the page has closed.
    ctx.deps.globalLogic.reconcileContentEntityTagCache(tagsByContentId);
  } catch (error) {
    // oxlint-disable-next-line architecture/logic-signal -- Rule W: a failed reconcile is reported also when the page has closed.
    ctx.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "tag-picker:reconcile-content-entity-tags",
        errorClass: "yellow",
      },
    });
    // oxlint-disable-next-line architecture/logic-signal -- Rule W: a failed reconcile is logged also when the page has closed.
    ctx.deps.services.logger.error("Failed to reconcile content entity tags", {
      error,
    });
  }
}
