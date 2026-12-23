import {
  shouldEnableListModeToggle,
  getAvailableTagFolders,
  isAddToContentContext,
  getRootFolderId,
  getSelectedTagIds,
} from "../ui/tree-model";
import { shouldEnableViewMode } from "./tag-picker-selectors";
import { usesStaticTagSource } from "./tag-picker-context-queries";
import { loadServerTags } from "./tag-picker-search-operations";
import type { TagPickerOperationContext } from "./tag-picker-operation-context";

type TagPickerLoadOperationsDeps = Pick<
  TagPickerOperationContext,
  | "deps"
  | "runtime"
  | "getSignal"
  | "getState"
  | "setState"
  | "getInputs"
  | "getSnapshot"
  | "executeTask"
>;

function collectContextualTagIdsToHydrate(
  ctx: TagPickerLoadOperationsDeps,
): string[] {
  const ids = new Set<string>();
  for (const tagId of getSelectedTagIds(ctx.getSnapshot())) {
    ids.add(tagId);
  }
  for (const tagId of ctx.getState().recentTagIds) {
    ids.add(tagId);
  }
  if (ctx.getInputs().hideFolders !== true) {
    for (const folder of Object.values(
      getAvailableTagFolders(ctx.getSnapshot()),
    )) {
      for (const member of folder.members) {
        if (member.type === "tag") {
          ids.add(member.id);
        }
      }
    }
  }
  return Array.from(ids);
}

export async function hydrateMissingContextualTagEntities(
  ctx: TagPickerLoadOperationsDeps,
): Promise<void> {
  const signal = ctx.getSignal();
  if (signal.aborted || usesStaticTagSource(ctx)) {
    return;
  }
  const tagIds = collectContextualTagIdsToHydrate(ctx);
  if (tagIds.length === 0) {
    return;
  }
  try {
    await ctx.deps.globalLogic.plugins.tags.ensureTagEntitiesLoaded(tagIds);
  } catch (error) {
    if (!signal.aborted) {
      const errorMessage = "Could not load some tags";
      if (ctx.getState().serverTagsLoadError == null) {
        ctx.setState({
          serverTagsLoadState: "error",
          serverTagsLoadError: errorMessage,
        });
      }
      ctx.getInputs().events.emitDetached({
        type: "showError",
        errorCategory: "yellow",
        message: errorMessage,
      });
      ctx.deps.services.logger.error(
        "Failed to hydrate contextual tag entities",
        { error },
      );
    }
  }
}

export async function refreshTree(
  ctx: TagPickerLoadOperationsDeps,
  options: { force?: boolean } = { force: false },
) {
  const signal = ctx.getSignal();
  if (usesStaticTagSource(ctx)) {
    ctx.setState({
      loadState: "success",
      loadError: null,
      serverTagsLoadState: "success",
      serverTagsLoadError: null,
      serverTagsHasMore: false,
    });
    expandFoldersForSelectedItems(ctx);
    return;
  }

  const errors: unknown[] = [];
  await ctx.executeTask("load", async () => {
    try {
      const needsFolders =
        ctx.getInputs().hideFolders !== true &&
        (options.force === true ||
          ctx.deps.globalLogic.plugins.tags.state.foldersLoadState !==
            "success");
      const foldersPromise = needsFolders
        ? ctx.deps.globalLogic.loadLibraryResourcesIntoGlobalCache({
            force: options.force,
          })
        : Promise.resolve();

      await Promise.all([
        foldersPromise,
        loadServerTags(ctx, {
          query: ctx.getState().query.trim(),
          append: false,
        }),
      ]);
      if (signal.aborted) {
        return;
      }
      await hydrateMissingContextualTagEntities(ctx);
    } catch (error) {
      errors.push(error);
      throw error;
    }
  });
  if (signal.aborted) {
    return;
  }
  // The load changed loadState; reveal the selected items in the tree.
  expandFoldersForSelectedItems(ctx);
  if (errors.length > 0) {
    throw errors[0];
  }
}

export async function hydratePickerPreferences(
  ctx: TagPickerLoadOperationsDeps,
) {
  if (!shouldEnableListModeToggle(ctx.getSnapshot())) {
    return;
  }

  await ctx.executeTask("preferences", async () => {
    try {
      const preferences = await ctx.deps.bgModules.tagPicker.getPreferences();
      const listMode = ctx.getInputs().forcedListMode ?? preferences.listMode;
      ctx.setState({
        listMode,
        recentTagIds: preferences.recentTagIds,
      });
    } catch (error) {
      // oxlint-disable-next-line architecture/logic-signal -- diagnostic log: a failed preferences read is logged also when the page has closed.
      ctx.deps.services.logger.warn("Failed to load tag picker preferences", {
        error,
      });
      throw error;
    }
  });
}

export async function loadViews(ctx: TagPickerLoadOperationsDeps) {
  if (
    !shouldEnableListModeToggle(ctx.getSnapshot()) &&
    !shouldEnableViewMode(ctx)
  ) {
    return;
  }
  const viewsPlugin = ctx.deps.globalLogic.plugins?.views;
  if (
    typeof viewsPlugin?.loadViewsIntoCache !== "function" &&
    typeof ctx.deps.bgModules.search?.listViews !== "function"
  ) {
    ctx.setState({ viewLoadState: "success" });
    expandFoldersForSelectedItems(ctx);
    return;
  }

  const errors: unknown[] = [];
  await ctx.executeTask("viewLoad", async () => {
    try {
      if (typeof viewsPlugin?.loadViewsIntoCache === "function") {
        await viewsPlugin.loadViewsIntoCache({ force: false });
      } else {
        const output = await ctx.deps.bgModules.search.listViews({});
        if (ctx.getSignal().aborted) return;
        ctx.setState({ views: output.views });
      }
    } catch (error) {
      errors.push(error);
      throw error;
    }
  });
  // The load changed viewLoadState; reveal the selected view.
  expandFoldersForSelectedItems(ctx);
  if (errors.length > 0) {
    throw errors[0];
  }
}

export function expandFoldersForSelectedItems(
  ctx: TagPickerLoadOperationsDeps,
) {
  const isSearchFilters = ctx.getInputs().displayContext === "searchFilters";
  if (
    (!isSearchFilters && !isAddToContentContext(ctx.getSnapshot())) ||
    ctx.getInputs().hideFolders === true
  ) {
    return;
  }

  const selectedTagIds = isSearchFilters
    ? new Set(ctx.getInputs().selectedTagIds ?? [])
    : getSelectedTagIds(ctx.getSnapshot());
  const selectedViewId = isSearchFilters
    ? ctx.getInputs().selectedViewId
    : undefined;

  if (selectedTagIds.size === 0 && selectedViewId == null) {
    return;
  }

  const tagFolders = getAvailableTagFolders(ctx.getSnapshot());
  const rootFolderId = getRootFolderId(ctx.getSnapshot());
  const foldersToExpand = new Set<string>();

  const collectMatchingAncestors = (
    folderId: string,
    ancestorFolderIds: string[],
  ) => {
    const folder = tagFolders[folderId];
    // A folder inside its own subtree would otherwise recurse forever.
    if (!folder || ancestorFolderIds.includes(folderId)) {
      return;
    }

    for (const member of folder.members) {
      const shouldRevealMember =
        (member.type === "tag" && selectedTagIds.has(member.id)) ||
        (member.type === "view" && member.id === selectedViewId);

      if (shouldRevealMember) {
        for (const ancestorFolderId of [...ancestorFolderIds, folderId]) {
          if (ancestorFolderId !== rootFolderId) {
            foldersToExpand.add(ancestorFolderId);
          }
        }
        continue;
      }

      if (member.type === "folder") {
        collectMatchingAncestors(member.id, [...ancestorFolderIds, folderId]);
      }
    }
  };

  collectMatchingAncestors(rootFolderId, []);

  if (foldersToExpand.size === 0) {
    return;
  }

  const expandedFolders = { ...ctx.getState().expandedFolders };
  let didChange = false;
  for (const folderId of foldersToExpand) {
    if (!expandedFolders[folderId]) {
      expandedFolders[folderId] = true;
      didChange = true;
    }
  }

  if (didChange) {
    ctx.setState({ expandedFolders });
  }
}

export function retryServerTagLoad(ctx: TagPickerLoadOperationsDeps): void {
  if (ctx.getState().loadState === "error") {
    void refreshTree(ctx, { force: false }).catch(() => undefined);
    return;
  }
  void loadServerTags(ctx, {
    query: ctx.getState().query.trim(),
    append: false,
  }).catch(() => undefined);
}
