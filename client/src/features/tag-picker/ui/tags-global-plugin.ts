import { Deferred, Effect, Result } from "effect";
import { getFailureReason } from "@/features/core/utils/is-fetch-transport-error";
import { cacheRead, runCacheRead } from "@/features/core/utils/cache-read";
import { isExpectedLoggedOutLoadError } from "@/features/core/utils/is-expected-logged-out-load-error";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import { LogicPlugin } from "@app/common/features/core/logic/logic-plugin";
import { createReader } from "@/features/core/logic/global-reader";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import type {
  FolderMemberType,
  SearchUserTagsParams,
  SearchUserTagsResult,
  TagsGlobalLogicPluginState,
  TagsReader,
} from "@/features/tag-picker/types";
import type { TaskState } from "@app/common/features/core/logic/logic";
import {
  addTagForContentEntity,
  applyTagToContentEntityCache,
  persistTagForContentEntity,
  persistTagRemovalForContentEntity,
  removeTagForContentEntity,
  removeTagFromContentEntityCache,
} from "../ui/content-entity-tag-operations";
import {
  saveLibraryChange,
  type LibraryChange,
  type PendingLibraryChange,
} from "../ui/library-change";
import {
  saveNewTagOrFolder,
  saveTagOfAccount,
  type TagSave,
} from "../ui/new-tag-operations";
import type { TagsGlobalLogicPluginDependencies } from "../ui/tags-global-plugin-types";
import { isInFolder, MOVE_INTO_ITSELF_MESSAGE } from "../utils/folder-tree";
import {
  addNewItemToTagLibrary,
  addViewToTagFolder,
  buildSharedResourceTagLibrary,
  buildTagLibrary,
  deleteFromTagLibrary,
  getRootFolderId,
  mergeTagEntities,
  moveInTagFolders,
  normalizeTagId,
  removeFromTagFolder,
  renameInTagLibrary,
} from "../utils/tag-library-updates";
import { trackAccount } from "@/features/core/utils/track-account";

export type { TagsGlobalLogicPluginState } from "@/features/tag-picker/types";

export class TagsGlobalPlugin extends LogicPlugin<
  TagsGlobalLogicPluginDependencies,
  TagsGlobalLogicPluginState
> {
  readonly reader: TagsReader = createReader(this);

  private loadAllTagsPromise: Promise<TagEntity[] | undefined> | null = null;
  /** The failure of a shared load that no caller has reported yet. */
  private unreportedLoadError: unknown;
  private readonly pendingLibraryChanges = new Set<PendingLibraryChange>();
  private savedLibraryChangeCount = 0;

  applyViewerBridgeSnapshot(update: Partial<TagsGlobalLogicPluginState>): void {
    this.setState(update);
  }

  constructor(deps: TagsGlobalLogicPluginDependencies) {
    super({
      deps,
      initialState: {
        loadError: null,
        loadState: "pristine",
        foldersLoadError: null,
        foldersLoadState: "pristine",
        tagFolders: {},
        tagEntities: {},
      },
    });
  }

  replaceCachedTagEntities(
    tagEntities: TagsGlobalLogicPluginState["tagEntities"],
  ): void {
    this.setState({ tagEntities });
  }

  setCachedLibraryTags(snapshot: Partial<TagsGlobalLogicPluginState>): void {
    if (snapshot.loadState && snapshot.loadState !== "running")
      this.loadAllTagsPromise = null;
    const next: Partial<TagsGlobalLogicPluginState> = { ...snapshot };
    if (
      snapshot.loadState !== undefined &&
      snapshot.foldersLoadState === undefined
    ) {
      next.foldersLoadState = snapshot.loadState;
      next.foldersLoadError = snapshot.loadError ?? null;
    }
    this.setState(next);
  }

  setCachedLibraryFolders(params: {
    loadState: TaskState;
    loadError: string | null;
    tagFolders: TagsGlobalLogicPluginState["tagFolders"];
    tags?: TagEntity[];
  }): void {
    this.setState({
      foldersLoadState: params.loadState,
      foldersLoadError: params.loadError,
      tagFolders: params.tagFolders,
    });
    if (params.tags?.length) {
      this.cacheTagEntities(params.tags);
    }
  }

  setSharedResourceTags(tagEntities: TagEntity[], rootFolderId: string): void {
    this.setState({
      loadState: "success",
      loadError: null,
      foldersLoadState: "success",
      foldersLoadError: null,
      ...buildSharedResourceTagLibrary(tagEntities, rootFolderId),
    });
  }

  cacheTagEntities = (tagEntities: TagEntity[]): void => {
    const nextTagEntities = mergeTagEntities(
      this.state.tagEntities,
      tagEntities,
    );

    if (nextTagEntities !== this.state.tagEntities) {
      this.setState({ tagEntities: nextTagEntities });
    }
  };

  private changeLibrary<A>(params: LibraryChange<A>): Promise<A | undefined> {
    return saveLibraryChange(
      {
        getUserId: () => this.deps.getGlobalState().user?.id,
        getState: () => this.state,
        pendingChanges: this.pendingLibraryChanges,
        show: (shown) => this.setState(shown),
        countSave: () => this.savedLibraryChangeCount++,
        reload: () => this.loadAllTagsIntoCache({ force: true }),
        showError: (message, error) => this.showWriteError(message, error),
      },
      params,
    );
  }

  private getRunningLibraryChanges(): PendingLibraryChange[] {
    const userId = this.deps.getGlobalState().user?.id;
    return [...this.pendingLibraryChanges].filter(
      (change) => change.userId === userId,
    );
  }

  trackLibraryChanges = (): (() => boolean) => {
    const count = this.savedLibraryChangeCount;
    return () =>
      count !== this.savedLibraryChangeCount ||
      this.getRunningLibraryChanges().length > 0;
  };

  waitForLibraryChanges = (): Effect.Effect<void> =>
    Effect.suspend(() =>
      Effect.forEach(
        this.getRunningLibraryChanges(),
        ({ ended }) => Deferred.await(ended),
        { discard: true },
      ),
    );

  private saveTag<A>(context: string, save: TagSave<A>) {
    return saveTagOfAccount(this.deps, { context, save });
  }

  /** Rule W: the user learns that a change was not saved, also after cleanup. */
  private showWriteError(message: string, error: unknown): void {
    this.deps.events.emitDetached({
      type: "showError",
      errorCategory: "red",
      message: message + getFailureReason(error),
    });
  }

  private readonly tagCache = {
    deps: this.deps,
    getState: () => this.state,
    setState: (updates: Partial<TagsGlobalLogicPluginState>) =>
      this.setState(updates),
  };

  applyTagToContentEntityCache = (params: {
    contentId: string;
    tagId: string;
    tagEntity?: TagEntity;
  }): { didChange: boolean; allowed: boolean } =>
    applyTagToContentEntityCache(this.tagCache, params);

  removeTagFromContentEntityCache = (params: {
    contentId: string;
    tagId: string;
    emitCurrentContentEntityUpdated?: boolean;
  }): boolean => removeTagFromContentEntityCache(this.deps, params);

  persistTagForContentEntity = (params: {
    contentId: string;
    tagId: string;
    name?: string;
  }): Promise<void> => persistTagForContentEntity(this.deps, params);

  persistTagRemovalForContentEntity = (params: {
    contentId: string;
    tagId: string;
  }): Promise<void> => persistTagRemovalForContentEntity(this.deps, params);

  addTagForContentEntity = (
    params:
      | { contentId: string; tagId: string; name?: string }
      | { contentId: string; name: string; tagId?: string },
  ): Promise<void> => addTagForContentEntity(this.tagCache, params);

  renameTagOrFolder = (params: {
    id: string;
    name: string;
    type: "tag" | "folder";
  }): Promise<void> =>
    this.changeLibrary({
      failureMessage: "Error renaming tag/folder: ",
      prepare: () => {
        const { id, type } = params;
        const name = params.name.trim();
        if (!name) return undefined;
        return {
          shown: renameInTagLibrary(this.state, { id, name, type }),
          save:
            type === "folder"
              ? cacheRead(() => this.deps.folders.renameFolder(id, name))
              : this.saveTag("tags-plugin:rename-tag", (expectedUserId) =>
                  this.deps.pageInteractions.renameTag({
                    tagId: id,
                    name,
                    expectedUserId,
                  }),
                ),
        };
      },
    });

  updateTag = (params: {
    tagId: string;
    data: Partial<Omit<TagEntity, "id" | "created_at">>;
  }): Promise<void> =>
    this.changeLibrary({
      failureMessage: "Error updating tag: ",
      rejects: true,
      prepare: () => {
        const { tagEntities } = this.state;
        const tag = tagEntities[params.tagId];
        return {
          shown: tag && {
            tagEntities: {
              ...tagEntities,
              [params.tagId]: {
                ...tag,
                ...params.data,
                updated_at: Date.now(),
              },
            },
          },
          save: this.saveTag("tags-plugin:update-tag", (expectedUserId) =>
            this.deps.pageInteractions.updateTag({
              tagId: params.tagId,
              data: params.data,
              expectedUserId,
            }),
          ),
        };
      },
    });

  moveTagOrFolder = (params: {
    itemId: string;
    itemType?: FolderMemberType;
    newparent_id: string | undefined;
    newPosition: number;
    oldparent_id?: string | undefined;
    isMove?: boolean;
  }): Promise<void> =>
    this.changeLibrary({
      failureMessage: "Error moving tag/folder: ",
      prepare: () => {
        const { itemId, newparent_id, newPosition, oldparent_id } = params;
        const { tagFolders } = this.state;
        if (!tagFolders) return undefined;

        const isFolder = !!tagFolders[itemId];
        const isMove = isFolder || (params.isMove ?? true);
        const itemType = params.itemType ?? (isFolder ? "folder" : "tag");
        const rootFolderId = getRootFolderId(tagFolders);
        const targetId = newparent_id ?? rootFolderId;
        if (
          isFolder &&
          isInFolder(Object.values(tagFolders), {
            folderId: targetId,
            outerFolderId: itemId,
          })
        ) {
          throw new Error(MOVE_INTO_ITSELF_MESSAGE);
        }
        return {
          shown: {
            tagFolders: moveInTagFolders(tagFolders, {
              itemId,
              itemType,
              sourceId: oldparent_id ?? rootFolderId,
              targetId,
              position: newPosition,
              isMove,
            }),
          },
          save: cacheRead(() =>
            this.deps.folders.reorderFolderChild({
              sourceLocationId: oldparent_id,
              targetLocationId: newparent_id,
              reorderedEntity: {
                id: itemId,
                type: itemType,
                newOrder: newPosition,
              },
              isCopy: !isMove,
            }),
          ),
        };
      },
    });

  addViewToFolder = (params: {
    folderId: string;
    viewId: string;
    position?: number;
  }): Promise<void> =>
    this.changeLibrary({
      failureMessage: "Error adding view to folder: ",
      prepare: () => {
        const { tagFolders } = this.state;
        const targetFolder = tagFolders[params.folderId];
        if (!targetFolder) return undefined;
        return {
          shown: {
            tagFolders: {
              ...tagFolders,
              [params.folderId]: addViewToTagFolder(targetFolder, params),
            },
          },
          save: cacheRead(() => this.deps.folders.addViewToFolder(params)),
        };
      },
    });

  searchUserTags = (
    params: SearchUserTagsParams = {},
  ): Effect.Effect<SearchUserTagsResult, unknown> => {
    const { signal } = this;
    const userId = this.deps.getGlobalState().user?.id;
    return cacheRead((readSignal) =>
      this.deps.folders.searchUserTags(params, { signal: readSignal }),
    ).pipe(
      Effect.tap((result) =>
        Effect.sync(() => {
          if (signal.aborted || this.deps.getGlobalState().user?.id !== userId)
            return;
          if (result.tags.length > 0) {
            this.cacheTagEntities(result.tags);
          }
        }),
      ),
      Effect.catch((error) =>
        isExpectedLoggedOutLoadError(error)
          ? Effect.succeed({ tags: [], hasMore: false })
          : Effect.fail(error),
      ),
    );
  };

  ensureTagEntitiesLoaded = (tagIds: string[]): Promise<TagEntity[]> => {
    const missingIds = Array.from(
      new Set(
        tagIds
          .map((id) => normalizeTagId(id))
          .filter((id): id is string => id != null),
      ),
    ).filter((id) => this.state.tagEntities[id] == null);
    if (missingIds.length === 0) {
      return Promise.resolve([]);
    }
    const { signal } = this;
    const isSameAccount = trackAccount(this.deps.getGlobalState);
    return runCacheRead(
      cacheRead(() =>
        this.deps.pageInteractions.getTagEntities({ tag_ids: missingIds }),
      ).pipe(
        Effect.map((tags) => {
          if (!isSameAccount()) return [];
          if (tags.length > 0) this.cacheTagEntities(tags);
          return tags;
        }),
        Effect.catch((error) => {
          if (!isSameAccount() || isExpectedLoggedOutLoadError(error)) {
            return Effect.succeed([]);
          }
          if (!signal.aborted) {
            this.deps.captureError?.(
              error,
              "tags-plugin:hydrate-tag-entities",
              "yellow",
            );
          }
          return Effect.fail(error);
        }),
      ),
    );
  };

  loadAllTagsIntoCache = (
    options: { force?: boolean } = {},
  ): Promise<TagEntity[] | undefined> => {
    if (!options.force && this.state.loadState === "success") {
      return Promise.resolve(Object.values(this.state.tagEntities));
    }
    const { signal } = this;
    const load =
      (options.force ? null : this.loadAllTagsPromise) ??
      this.startLoadingAllTags(options);
    return runCacheRead(
      cacheRead(() => load).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            // A restarted plugin can wait for the load of a closed run.
            if (signal.aborted || this.unreportedLoadError !== error) return;
            this.unreportedLoadError = undefined;
            this.deps.captureError?.(
              error,
              "tags-plugin:load-all-tags",
              "yellow",
            );
            this.deps.events.emitDetached({
              type: "showError",
              errorCategory: "yellow",
              message: "Error loading tags: " + (error as Error).message,
            });
          }),
        ),
      ),
    );
  };

  private startLoadingAllTags(options: {
    force?: boolean;
  }): Promise<TagEntity[] | undefined> {
    // A reload keeps loaded tags in `success` until the new ones
    // replace them.
    if (this.state.loadState !== "success") {
      this.setState({ loadState: "running", loadError: null });
    }

    const loadPromise: Promise<TagEntity[] | undefined> = runCacheRead(
      Effect.gen({ self: this }, function* () {
        const result = yield* Effect.result(
          cacheRead(() =>
            this.deps.loadLibraryResourcesIntoGlobalCache({
              ...options,
              requireFullTags: true,
            }),
          ),
        );
        if (Result.isSuccess(result)) {
          const resources = result.success;
          const library = buildTagLibrary(resources);
          if (this.loadAllTagsPromise !== loadPromise)
            return Object.values(library.tagEntities);

          this.setState({
            loadState: "success",
            loadError: null,
            foldersLoadState: "success",
            foldersLoadError: null,
            ...library,
          });

          return Object.values(library.tagEntities);
        }
        const error = result.failure;
        if (this.loadAllTagsPromise !== loadPromise)
          return yield* Effect.fail(error);
        if (error instanceof Error && error.name === "AbortError")
          return yield* Effect.fail(error);
        if (isExpectedLoggedOutLoadError(error)) {
          // Without a user the library is empty.
          this.setState({
            loadState: "success",
            loadError: null,
            foldersLoadState: "success",
            foldersLoadError: null,
            tagEntities: {},
            tagFolders: {},
          });
          return [];
        }

        // The library owner has already reported its own failure.
        if (this.state.loadState === "error") return yield* Effect.fail(error);
        this.setState({
          loadState: "error",
          loadError: error instanceof Error ? error.message : String(error),
        });
        this.unreportedLoadError = error;
        return yield* Effect.fail(error);
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            if (this.loadAllTagsPromise === loadPromise) {
              this.loadAllTagsPromise = null;
            }
          }),
        ),
      ),
    );

    this.loadAllTagsPromise = loadPromise;
    return loadPromise;
  }

  createTagOrFolder = (params: {
    name: string;
    type: "tag" | "folder";
    parent_id: string;
    position: number;
    id?: string;
    addToFolder?: boolean;
  }): Promise<string | undefined> =>
    this.changeLibrary({
      failureMessage: "Error creating tag/folder: ",
      prepare: () => {
        const { type, position } = params;
        const name = params.name.trim();
        if (!name) return undefined;
        const parentId =
          normalizeTagId(params.parent_id) ??
          normalizeTagId(getRootFolderId(this.state.tagFolders));
        const isInFolder = type === "folder" || params.addToFolder !== false;
        if (isInFolder && !parentId) {
          throw new Error("No target folder available for creating tag/folder");
        }

        const item = {
          id: normalizeTagId(params.id) ?? generateUUID(),
          name,
          type,
          folderId: isInFolder ? parentId : undefined,
          position,
        };
        return {
          shown: addNewItemToTagLibrary(this.state, item),
          save: saveNewTagOrFolder(
            {
              folders: this.deps.folders,
              createTag: (tag) =>
                this.saveTag("tags-plugin:create-tag", (expectedUserId) =>
                  this.deps.pageInteractions.createNewTag({
                    ...tag,
                    expectedUserId,
                  }),
                ),
            },
            item,
          ),
          // The library shows an ID that does not exist.
          needsReload: (storedId) => storedId !== item.id,
        };
      },
    });

  deleteTagOrFolder = (params: {
    id: string;
    type: "tag" | "folder";
  }): Promise<void> =>
    this.changeLibrary({
      rejects: true,
      prepare: () => ({
        shown: deleteFromTagLibrary(this.state, params),
        save:
          params.type === "folder"
            ? cacheRead(() => this.deps.folders.deleteFolder(params.id))
            : this.saveTag(
                "tags-plugin:delete-tag-or-folder",
                (expectedUserId) =>
                  this.deps.pageInteractions.deleteTag({
                    tagId: params.id,
                    expectedUserId,
                  }),
              ),
      }),
    });

  removeFolderMember = (params: {
    folderId: string;
    memberId: string;
  }): Promise<void> =>
    this.changeLibrary({
      rejects: true,
      prepare: () => {
        const { tagFolders } = this.state;
        if (!tagFolders[params.folderId]) return undefined;
        const { folderId, memberId } = params;
        return {
          shown: { tagFolders: removeFromTagFolder(tagFolders, params) },
          save: cacheRead(() =>
            this.deps.folders.removeFolderMember({ folderId, memberId }),
          ),
        };
      },
    });

  removeTagForContentEntity = (params: {
    contentId: string;
    tagId: string;
  }): Promise<void> => removeTagForContentEntity(this.deps, params);
}
