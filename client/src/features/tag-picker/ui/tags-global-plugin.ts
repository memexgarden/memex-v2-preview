import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import { Effect, Result } from "effect";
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
  applyTagToContentEntityCache,
  getContentEntityTagIndex,
  persistTagForContentEntity,
  persistTagRemovalForContentEntity,
  removeTagFromContentEntityCache,
  restoreTagInContentEntityCache,
} from "../ui/content-entity-tag-operations";
import { saveNewTagOrFolder } from "../ui/new-tag-operations";
import type { TagsGlobalLogicPluginDependencies } from "../ui/tags-global-plugin-types";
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

export type { TagsGlobalLogicPluginState } from "@/features/tag-picker/types";

export class TagsGlobalPlugin extends LogicPlugin<
  TagsGlobalLogicPluginDependencies,
  TagsGlobalLogicPluginState
> {
  readonly reader: TagsReader = createReader(this);

  private loadAllTagsPromise: Promise<TagEntity[] | undefined> | null = null;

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

  /**
   * Runs a write of the user's library. The cache already shows the change, so
   * a failed write reads the library again.
   *
   * Rule W: the write and its failure log run to the end after cleanup, so
   * this method does not check the signal.
   */
  private async writeOrReload<T>(params: {
    write: () => Promise<T>;
    logFailure: (error: unknown) => void;
  }): Promise<T> {
    try {
      return await params.write();
    } catch (error) {
      params.logFailure(error);
      await this.loadAllTagsIntoCache({ force: true });
      throw error;
    }
  }

  /** Rule W: the user learns that a change was not saved, also after cleanup. */
  private showWriteError(message: string, error: unknown): void {
    this.deps.events.emitDetached({
      type: "showError",
      errorCategory: "red",
      message: message + (error as Error).message,
    });
  }

  /** Rule W: the report of a failed user write is due also after cleanup. */
  private captureWriteError(error: unknown, context: string): void {
    this.deps.captureError?.(error, context, "red");
  }

  applyTagToContentEntityCache = (params: {
    contentId: string;
    tagId: string;
    tagEntity?: TagEntity;
  }): { didChange: boolean; allowed: boolean } =>
    applyTagToContentEntityCache(
      {
        deps: this.deps,
        getState: () => this.state,
        setState: (updates) => this.setState(updates),
      },
      params,
    );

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

  addTagForContentEntity = async (
    params:
      | { contentId: string; tagId: string; name?: string }
      | { contentId: string; name: string; tagId?: string },
  ) => {
    try {
      let finalTagId = normalizeTagId(params.tagId);
      if (!finalTagId && params.name) {
        finalTagId = generateUUID();
      }

      if (!finalTagId) {
        throw new Error("No tagId or name provided");
      }

      const tagEntity =
        params.name && !this.state.tagEntities[finalTagId]
          ? {
              id: finalTagId,
              name: params.name,
              created_at: Date.now(),
              updated_at: Date.now(),
            }
          : undefined;
      const cacheResult = this.applyTagToContentEntityCache({
        contentId: params.contentId,
        tagId: finalTagId,
        tagEntity,
      });
      if (!cacheResult.allowed || !cacheResult.didChange) {
        return;
      }

      return await this.persistTagForContentEntity({
        contentId: params.contentId,
        tagId: finalTagId,
        name: params.name,
      });
    } catch (error) {
      this.showWriteError("Error adding tag: ", error);
    }
  };

  renameTagOrFolder = async (params: {
    id: string;
    name: string;
    type: "tag" | "folder";
  }) => {
    try {
      const { id, name, type } = params;
      const trimmed = name.trim();
      if (!trimmed) return;

      this.setState(
        renameInTagLibrary(this.state, { id, name: trimmed, type }),
      );

      await this.writeOrReload({
        write: async () => {
          if (type === "folder") {
            await this.deps.folders.renameFolder(id, trimmed);
          } else {
            await this.deps.pageInteractions.renameTag({
              tagId: id,
              name: trimmed,
            });
          }
        },
        logFailure: (error) =>
          this.deps.logger.error("Failed to rename tag/folder", { error }),
      });
    } catch (error) {
      this.showWriteError("Error renaming tag/folder: ", error);
    }
  };

  updateTag = async (params: {
    tagId: string;
    data: Partial<Omit<TagEntity, "id" | "created_at">>;
  }) => {
    try {
      const previousTagEntities = this.state.tagEntities;
      const existingTag = previousTagEntities[params.tagId];
      const now = Date.now();

      if (existingTag) {
        this.setState({
          tagEntities: {
            ...previousTagEntities,
            [params.tagId]: {
              ...existingTag,
              ...params.data,
              updated_at: now,
            },
          },
        });
      }

      await this.writeOrReload({
        write: async () => {
          await this.deps.pageInteractions.updateTag({
            tagId: params.tagId,
            data: params.data,
          });
        },
        logFailure: (error) =>
          this.deps.logger.error("Failed to update tag", { error }),
      });
    } catch (error) {
      this.showWriteError("Error updating tag: ", error);
      throw error;
    }
  };

  moveTagOrFolder = async (params: {
    itemId: string;
    itemType?: FolderMemberType;
    newparent_id: string | undefined;
    newPosition: number;
    oldparent_id?: string | undefined;
    isMove?: boolean;
  }) => {
    try {
      const { itemId, newparent_id, newPosition, oldparent_id } = params;
      let { isMove = true } = params;
      const previousTagFolders = this.state.tagFolders;
      if (!previousTagFolders) return;

      const isFolder = !!previousTagFolders[itemId];
      if (isFolder) {
        isMove = true;
      }
      const itemType: FolderMemberType =
        params.itemType ?? (isFolder ? "folder" : "tag");

      const rootFolderId = getRootFolderId(this.state.tagFolders);
      const targetId = newparent_id ?? rootFolderId;
      const sourceId = oldparent_id ?? rootFolderId;

      this.setState({
        tagFolders: moveInTagFolders(previousTagFolders, {
          itemId,
          itemType,
          sourceId,
          targetId,
          position: newPosition,
          isMove,
        }),
      });

      await this.writeOrReload({
        write: async () => {
          await this.deps.folders.reorderFolderChild({
            sourceLocationId: oldparent_id,
            targetLocationId: newparent_id,
            reorderedEntity: {
              id: itemId,
              type: itemType,
              newOrder: newPosition,
            },
            isCopy: !isMove,
          });
        },
        logFailure: (error) =>
          this.deps.logger.error("Failed to persist reorder", { error }),
      });
    } catch (error) {
      this.showWriteError("Error moving tag/folder: ", error);
    }
  };

  addViewToFolder = async (params: {
    folderId: string;
    viewId: string;
    position?: number;
  }) => {
    try {
      const previousTagFolders = this.state.tagFolders;
      const targetFolder = previousTagFolders[params.folderId];
      if (!targetFolder) {
        return;
      }

      this.setState({
        tagFolders: {
          ...previousTagFolders,
          [params.folderId]: addViewToTagFolder(targetFolder, params),
        },
      });

      await this.writeOrReload({
        write: async () => {
          await this.deps.folders.addViewToFolder(params);
        },
        logFailure: (error) =>
          this.deps.logger.error("Failed to add view to folder", { error }),
      });
    } catch (error) {
      this.showWriteError("Error adding view to folder: ", error);
    }
  };

  searchUserTags = async (
    params: SearchUserTagsParams = {},
    request?: AbortSignal,
  ): Promise<SearchUserTagsResult> => {
    const { signal } = this;
    const lifetime = new AbortController();
    try {
      const result = await runCacheRead(
        cacheRead((readSignal) =>
          request
            ? this.deps.folders.searchUserTags(params, { signal: readSignal })
            : this.deps.folders.searchUserTags(params),
        ),
        request ? combineSignals(signal, request, lifetime.signal) : signal,
      );
      signal.throwIfAborted();
      request?.throwIfAborted();
      if (result.tags.length > 0) {
        this.cacheTagEntities(result.tags);
      }
      return result;
    } catch (error) {
      if (isExpectedLoggedOutLoadError(error)) {
        return { tags: [], hasMore: false };
      }
      throw error;
    } finally {
      lifetime.abort();
    }
  };

  ensureTagEntitiesLoaded = async (tagIds: string[]): Promise<TagEntity[]> => {
    const missingIds = Array.from(
      new Set(
        tagIds
          .map((id) => normalizeTagId(id))
          .filter((id): id is string => id != null),
      ),
    ).filter((id) => this.state.tagEntities[id] == null);
    if (missingIds.length === 0) {
      return [];
    }
    const { signal } = this;
    try {
      const tags = await runCacheRead(
        cacheRead(() =>
          this.deps.pageInteractions.getTagEntities({
            tag_ids: missingIds,
          }),
        ),
      );
      if (signal.aborted) return tags;
      if (tags.length > 0) {
        this.cacheTagEntities(tags);
      }
      return tags;
    } catch (error) {
      if (isExpectedLoggedOutLoadError(error)) {
        return [];
      }
      if (signal.aborted) throw error;
      this.deps.captureError?.(
        error,
        "tags-plugin:hydrate-tag-entities",
        "yellow",
      );
      throw error;
    }
  };

  loadAllTagsIntoCache = async (
    options: { force?: boolean } = {},
  ): Promise<TagEntity[] | undefined> => {
    if (!options.force) {
      if (this.state.loadState === "success") {
        return Object.values(this.state.tagEntities);
      }

      if (this.loadAllTagsPromise) {
        return this.loadAllTagsPromise;
      }
    }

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
        // The current signal: a restarted plugin waits for this load too.
        if (!this.signal.aborted) {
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
        }
        return yield* Effect.fail(error);
      }),
    );

    this.loadAllTagsPromise = loadPromise;

    try {
      return await loadPromise;
    } finally {
      if (this.loadAllTagsPromise === loadPromise) {
        this.loadAllTagsPromise = null;
      }
    }
  };

  createTagOrFolder = async (params: {
    name: string;
    type: "tag" | "folder";
    parent_id: string;
    position: number;
    id?: string;
    addToFolder?: boolean;
  }) => {
    try {
      const { name, type, parent_id, position } = params;
      const trimmed = name.trim();
      if (!trimmed) return;
      const shouldAddToFolder =
        type === "folder" || params.addToFolder !== false;

      const resolvedParentId =
        normalizeTagId(parent_id) ??
        normalizeTagId(getRootFolderId(this.state.tagFolders));
      if (shouldAddToFolder && !resolvedParentId) {
        throw new Error("No target folder available for creating tag/folder");
      }

      const tagId = normalizeTagId(params.id) ?? generateUUID();

      this.setState(
        addNewItemToTagLibrary(this.state, {
          id: tagId,
          name: trimmed,
          type,
          folderId: shouldAddToFolder ? resolvedParentId : undefined,
          position,
        }),
      );

      return await this.writeOrReload({
        write: () =>
          saveNewTagOrFolder(this.deps, {
            id: tagId,
            name: trimmed,
            type,
            folderId: shouldAddToFolder ? resolvedParentId : undefined,
            position,
          }),
        logFailure: (error) =>
          this.deps.logger.error("Failed to create tag/folder", { error }),
      });
    } catch (error) {
      this.showWriteError("Error creating tag/folder: ", error);
    }
  };

  deleteTagOrFolder = async (params: {
    id: string;
    type: "tag" | "folder";
  }) => {
    try {
      const { id, type } = params;
      this.setState(deleteFromTagLibrary(this.state, { id, type }));

      await this.writeOrReload({
        write: async () => {
          if (type === "tag") {
            await this.deps.pageInteractions.deleteTag({
              tagId: id,
            });
          } else {
            await this.deps.folders.deleteFolder(id);
          }
        },
        logFailure: (error) =>
          this.deps.logger.error("Failed to delete tag/folder", { error }),
      });
    } catch (error) {
      this.captureWriteError(error, "tags-plugin:delete-tag-or-folder");
      throw error;
    }
  };

  removeFolderMember = async (params: {
    folderId: string;
    memberId: string;
  }) => {
    try {
      const { folderId, memberId } = params;
      const previousTagFolders = this.state.tagFolders;

      if (!previousTagFolders[folderId]) return;

      this.setState({
        tagFolders: removeFromTagFolder(previousTagFolders, params),
      });

      await this.writeOrReload({
        write: async () => {
          await this.deps.folders.removeFolderMember({
            folderId,
            memberId,
          });
        },
        logFailure: (error) =>
          this.deps.logger.error("Failed to remove folder member", { error }),
      });
    } catch (error) {
      this.captureWriteError(error, "tags-plugin:remove-folder-member");
      throw error;
    }
  };

  removeTagForContentEntity = async (params: {
    contentId: string;
    tagId: string;
  }) => {
    const tagIndex = getContentEntityTagIndex(this.deps, params);
    const didChange = this.removeTagFromContentEntityCache({
      ...params,
      emitCurrentContentEntityUpdated: true,
    });

    if (didChange) {
      try {
        await this.persistTagRemovalForContentEntity(params);
      } catch (error) {
        restoreTagInContentEntityCache(this.deps, { ...params, tagIndex });
        throw error;
      }
    }
  };
}
