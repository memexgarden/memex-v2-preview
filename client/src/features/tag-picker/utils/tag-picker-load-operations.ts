import type {
  RpcCallOptions,
  RemoteClient,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import type { TagPickerBackgroundRemoteInterface } from "../types";
import type {
  ListViewsInput,
  ListViewsOutput,
} from "@app/common/features/views/types";
import { Effect } from "effect";
import { cacheRead, runCacheRead } from "@/features/core/utils/cache-read";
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

export function hydrateMissingContextualTagEntities(
  ctx: TagPickerLoadOperationsDeps,
): Effect.Effect<void> {
  return Effect.suspend(() => {
    const signal = ctx.getSignal();
    if (signal.aborted || usesStaticTagSource(ctx)) return Effect.void;
    const tagIds = collectContextualTagIdsToHydrate(ctx);
    if (tagIds.length === 0) return Effect.void;
    return cacheRead(() =>
      ctx.deps.globalLogic.plugins.tags.ensureTagEntitiesLoaded(tagIds),
    ).pipe(
      Effect.asVoid,
      Effect.catch((error) =>
        Effect.sync(() => {
          if (signal.aborted) return;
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
        }),
      ),
    );
  });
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
  await ctx.executeTask("load", () =>
    Effect.gen(function* () {
      const needsFolders =
        ctx.getInputs().hideFolders !== true &&
        (options.force === true ||
          ctx.deps.globalLogic.plugins.tags.state.foldersLoadState !==
            "success");
      // A failed load does not stop the other one.
      const [folders, tags] = yield* Effect.all(
        [
          Effect.exit(
            needsFolders
              ? cacheRead(() =>
                  ctx.deps.globalLogic.loadLibraryResourcesIntoGlobalCache({
                    force: options.force,
                  }),
                )
              : Effect.void,
          ),
          Effect.exit(
            loadServerTags(ctx, {
              query: ctx.getState().query.trim(),
              append: false,
            }),
          ),
        ],
        { concurrency: "unbounded" },
      );
      yield* folders;
      yield* tags;
      if (signal.aborted) return;
      yield* hydrateMissingContextualTagEntities(ctx);
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          errors.push(error);
        }),
      ),
    ),
  );
  if (signal.aborted) return;
  // The load changed loadState; reveal the selected items in the tree.
  expandFoldersForSelectedItems(ctx);
  if (errors.length > 0) {
    throw errors[0];
  }
}

function isRemotePicker(
  picker: TagPickerBackgroundRemoteInterface,
): picker is RemoteClient<TagPickerBackgroundRemoteInterface> {
  return typeof picker === "function";
}

export async function hydratePickerPreferences(
  ctx: TagPickerLoadOperationsDeps,
) {
  if (!shouldEnableListModeToggle(ctx.getSnapshot())) {
    return;
  }

  const signal = ctx.getSignal();
  await ctx.executeTask("preferences", () =>
    Effect.gen(function* () {
      const picker = ctx.deps.bgModules.tagPicker;
      const preferences = yield* cacheRead((readSignal) =>
        (isRemotePicker(picker)
          ? picker({ signal: readSignal })
          : picker
        ).getPreferences(),
      );
      if (signal.aborted) return;
      ctx.setState({
        listMode: ctx.getInputs().forcedListMode ?? preferences.listMode,
        recentTagIds: preferences.recentTagIds,
      });
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (signal.aborted) return;
          ctx.deps.bgModules.errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "Failed to load tag picker preferences",
              errorClass: "yellow",
            },
          });
          ctx.getInputs().events.emitDetached({
            type: "showError",
            errorCategory: "yellow",
            message: "Could not load tag picker preferences",
          });
        }),
      ),
    ),
  );
}

export async function loadViews(
  ctx: TagPickerLoadOperationsDeps,
): Promise<void> {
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
  const signal = ctx.getSignal();
  const userId = ctx.deps.globalLogic.state.user?.id;
  await ctx.executeTask("viewLoad", () =>
    Effect.gen(function* () {
      if (typeof viewsPlugin?.loadViewsIntoCache === "function") {
        yield* cacheRead(() =>
          viewsPlugin.loadViewsIntoCache({ force: false }),
        );
      } else {
        const search: {
          listViews(
            input: ListViewsInput,
            options: RpcCallOptions,
          ): Promise<ListViewsOutput>;
        } = ctx.deps.bgModules.search;
        const output = yield* cacheRead((readSignal) =>
          search.listViews({}, { signal: readSignal }),
        );
        if (signal.aborted || userId !== ctx.deps.globalLogic.state.user?.id)
          return;
        ctx.setState({ views: output.views });
      }
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          errors.push(error);
        }),
      ),
    ),
  );
  if (signal.aborted) return;
  if (userId !== ctx.deps.globalLogic.state.user?.id) return loadViews(ctx);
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
  void runCacheRead(
    loadServerTags(ctx, {
      query: ctx.getState().query.trim(),
      append: false,
    }),
  ).catch(() => undefined);
}
