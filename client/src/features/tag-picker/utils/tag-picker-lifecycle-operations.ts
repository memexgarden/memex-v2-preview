import { runCacheRead } from "@/features/core/utils/cache-read";
import type { TagPickerLogicProps } from "../ui/tag-picker-logic-types";
import { handleDragEnd } from "./tag-picker-drag-operations";
import {
  expandFoldersForSelectedItems,
  hydrateMissingContextualTagEntities,
  hydratePickerPreferences,
  loadViews,
  refreshTree,
} from "./tag-picker-load-operations";
import { removeMobileDragListeners } from "./tag-picker-mobile-drag-operations";
import type { TagPickerOperationContext } from "./tag-picker-operation-context";
import { setQuery } from "./tag-picker-search-operations";

type TagPickerLifecycleOperationsDeps = Pick<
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

/** The first loads of the picker: preferences, tags and views together. */
export async function loadInitialPickerData(
  ctx: TagPickerLifecycleOperationsDeps,
): Promise<void> {
  const signal = ctx.getSignal();
  await Promise.all([
    hydratePickerPreferences(ctx).then(() => {
      if (!signal.aborted) {
        return runCacheRead(hydrateMissingContextualTagEntities(ctx));
      }
    }),
    refreshTree(ctx, { force: false }),
    loadViews(ctx),
  ]).catch((error) => {
    // oxlint-disable-next-line architecture/logic-signal -- diagnostic log: an initialization failure is logged also when the page has closed.
    ctx.deps.services.logger.error("Failed to initialize tag picker", {
      error,
    });
  });
  if (!signal.aborted) {
    expandFoldersForSelectedItems(ctx);
  }
}

export function cleanupTagPicker(ctx: TagPickerLifecycleOperationsDeps): void {
  ctx.runtime.isTypedSearchScheduled = false;
  if (ctx.runtime.pendingServerTagSearchTimeout != null) {
    clearTimeout(ctx.runtime.pendingServerTagSearchTimeout);
    ctx.runtime.pendingServerTagSearchTimeout = null;
  }
  ctx.runtime.loadMoreIntersectionObserver?.disconnect();
  ctx.runtime.loadMoreIntersectionObserver = null;
  ctx.runtime.loadMoreSentinelElement = null;
  ctx.getInputs().onSearchHandleChange?.(null);
  removeMobileDragListeners(ctx);
  ctx.runtime.mobileDragState = null;
  handleDragEnd(ctx);
}

export function applyPickerInputsChange(
  ctx: TagPickerLifecycleOperationsDeps,
  previous: TagPickerLogicProps,
): void {
  const inputs = ctx.getInputs();
  if (
    previous.query !== inputs.query &&
    inputs.query !== undefined &&
    inputs.query !== ctx.getState().query
  ) {
    setQuery(ctx, inputs.query);
  }
  if (
    previous.initialQuery !== inputs.initialQuery &&
    inputs.initialQuery !== undefined
  ) {
    setQuery(ctx, inputs.initialQuery);
  }
  if (
    previous.selectedTagIds !== inputs.selectedTagIds ||
    previous.selectedViewId !== inputs.selectedViewId
  ) {
    expandFoldersForSelectedItems(ctx);
    void runCacheRead(hydrateMissingContextualTagEntities(ctx));
  }
}
