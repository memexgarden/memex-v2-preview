import { Effect } from "effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import {
  isAccountChangedError,
  requireCurrentAccount,
} from "@/features/core/utils/require-current-account";
import type {
  BackgroundModuleDeps,
  BackgroundModuleRemoteInterface,
} from "@/features/core/live/background-worker/common";
import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import type {
  TagPickerBackgroundRemoteInterface,
  TagPickerEvent,
  TagFolder,
  FolderMemberType,
  SearchUserTagsParams,
  SearchUserTagsResult,
} from "../types";
import {
  getChildFoldersToKeep,
  getNextPosition,
  isInFolder,
  MOVE_INTO_ITSELF_MESSAGE,
} from "../utils/folder-tree";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { assertUserCanWrite } from "@app/common/features/core/utils/read-only-demo-error";
import type { TagPickerPreferencesStorage } from "../storage/tag-picker-preferences-storage";

export interface TagPickerBackgroundState {}

export interface Deps extends BackgroundModuleDeps {
  preferencesStorage: TagPickerPreferencesStorage;
  /** The locks that all tabs of this origin share. */
  folderLocks: LockManager;
}

type FolderStorage = Deps["storage"]["tagPicker"];

/** One request of a folder change, for the account that asked for the change. */
type FolderStep = <A>(
  request: (storage: FolderStorage, userId: string) => Promise<A>,
) => Effect.Effect<A, unknown>;

const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

function getRootFolderId(folders: TagFolder[]): string | undefined {
  const rootFolder =
    folders.find(
      (folder) =>
        typeof folder.name === "string" && folder.name.toLowerCase() === "root",
    ) ?? folders.find((folder) => !folder.parent_id);
  return rootFolder?.id;
}

export class TagPickerBackgroundLogic extends LogicWithRPC<
  Deps,
  TagPickerBackgroundState,
  TagPickerEvent,
  TagPickerBackgroundRemoteInterface &
    BackgroundModuleRemoteInterface<TagPickerEvent>
> {
  constructor(deps: Deps) {
    super({ deps, initialState: {} });
  }

  private normalizeId = (id?: string | null): string | undefined => {
    if (!id) {
      return undefined;
    }
    const trimmed = id.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  };

  remoteInterface = this.createRemoteInterface({
    createFolder: this.createFolder,
    renameFolder: this.renameFolder,
    deleteFolder: this.deleteFolder,
    getTagFolders: this.getTagFolders,
    reorderFolderChild: this.reorderFolderChild,
    addViewToFolder: this.addViewToFolder,
    removeFolderMember: this.removeFolderMember,
    getPreferences: this.getPreferences,
    setListMode: this.setListMode,
    setRecentTagIds: this.setRecentTagIds,
    searchUserTags: this.searchUserTags,
    events: this.events,
  });

  private async requireCurrentUserId(): Promise<string> {
    const userId = (await this.deps.services.auth.getCurrentUser())?.uid;
    if (!userId) {
      throw new Error("User is not authenticated");
    }
    return userId;
  }

  private requireWriteAccount(
    expectedUserId?: string,
  ): Effect.Effect<string, unknown> {
    if (expectedUserId === undefined)
      return attempt(() => this.requireCurrentUserId());
    return requireCurrentAccount(this.deps.services.auth, expectedUserId).pipe(
      Effect.as(expectedUserId),
    );
  }

  protected async onInitialize(): Promise<void> {
    // The createFolder method creates folders for the current user.
  }

  getPreferences(): ReturnType<
    TagPickerBackgroundRemoteInterface["getPreferences"]
  > {
    return this.withRpcReadSignal((signal) =>
      runRpcRead(
        Effect.gen({ self: this }, function* () {
          const [storedListMode, storedRecentTagIds] = yield* Effect.all(
            [
              Effect.tryPromise({
                try: () => this.deps.preferencesStorage.readListMode(),
                catch: (error) => error,
              }),
              Effect.tryPromise({
                try: () => this.deps.preferencesStorage.readRecentTagIds(),
                catch: (error) => error,
              }),
            ],
            { concurrency: "unbounded" },
          );
          const listMode =
            storedListMode === "lastUsed"
              ? ("lastUsed" as const)
              : ("favourites" as const);
          return {
            listMode,
            recentTagIds: Array.isArray(storedRecentTagIds)
              ? storedRecentTagIds
                  .filter((tagId): tagId is string => typeof tagId === "string")
                  .slice(0, 50)
              : [],
          };
        }),
        signal,
      ),
    );
  }

  setListMode(params: { listMode: "lastUsed" | "favourites" }): Promise<void> {
    return this.deps.preferencesStorage.writeListMode(params.listMode);
  }

  setRecentTagIds(params: { tagIds: string[] }): Promise<void> {
    return this.deps.preferencesStorage.writeRecentTagIds(params.tagIds);
  }

  /**
   * Runs one change of the folders of the account that asks for it. A folder
   * stores its members as one value, so the changes of an account wait for each
   * other, also those of its other tabs.
   *
   * Rule W: the change finishes after its caller closes. Its failure is
   * reported here, so a caller only shows it.
   */
  private changeFolders<A>(
    operation: string,
    expectedUserId: string | undefined,
    change: (step: FolderStep) => Effect.Effect<A, unknown>,
  ): Promise<A> {
    const { services, storage, folderLocks } = this.deps;
    return runBoundaryEffect(
      Effect.uninterruptible(
        Effect.gen({ self: this }, function* () {
          const userId = yield* this.requireWriteAccount(expectedUserId);
          yield* Effect.try({
            try: () => assertUserCanWrite(userId),
            catch: (error) => error,
          });
          const step: FolderStep = (request) =>
            requireCurrentAccount(services.auth, userId).pipe(
              Effect.andThen(attempt(() => request(storage.tagPicker, userId))),
            );
          return yield* attempt(() =>
            folderLocks.request(`tag-folders:${userId}`, () =>
              runBoundaryEffect(change(step)),
            ),
          );
        }),
      ).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            if (isAccountChangedError(error)) return;
            services.errorHandling.captureError(error, {
              context: `tag-picker:${operation}`,
              errorClass: "red",
            });
          }),
        ),
      ),
    );
  }

  createFolder(
    name: string,
    parent_id: string,
    id?: string,
    position?: number,
    expectedUserId?: string,
  ): Promise<string> {
    const folderId = this.normalizeId(id) ?? generateUUID();
    return this.changeFolders("create-folder", expectedUserId, (step) =>
      Effect.gen(function* () {
        const parent = parent_id
          ? yield* step((folders, userId) =>
              folders.getFolder(userId, parent_id),
            )
          : null;
        const now = Date.now();
        yield* step((folders, userId) =>
          folders.createFolder(userId, {
            id: folderId,
            name,
            parent_id,
            members: [],
            created_at: now,
            updated_at: now,
          }),
        );
        if (parent) {
          yield* step((folders, userId) =>
            folders.addFolderMember(userId, parent_id, {
              id: folderId,
              type: "folder",
              position: position ?? getNextPosition(parent),
            }),
          );
        }
        return folderId;
      }),
    );
  }

  renameFolder(
    id: string,
    name: string,
    expectedUserId?: string,
  ): Promise<void> {
    return this.changeFolders("rename-folder", expectedUserId, (step) =>
      step((folders, userId) =>
        folders.updateFolder(userId, id, { name, updated_at: Date.now() }),
      ),
    );
  }

  /**
   * The child folders get their new place before the folder goes. The folder
   * leaves the lists last: a stop leaves an ID that no view shows, never a
   * folder that no list has. The same deletion again completes it.
   */
  deleteFolder(id: string, expectedUserId?: string): Promise<void> {
    return this.changeFolders("delete-folder", expectedUserId, (step) =>
      Effect.gen(function* () {
        const all = yield* step((folders, userId) => folders.getAll(userId));
        const listedIn = all.filter((folder) =>
          folder.members.some((member) => member.id === id),
        );
        if (listedIn.length === 0 && !all.some((folder) => folder.id === id)) {
          return yield* Effect.fail(new Error("Folder not found"));
        }
        const keptChildren = getChildFoldersToKeep(all, {
          deletedFolderId: id,
          rootFolderId: getRootFolderId(all),
        });
        for (const { id: childId, parentId, position } of keptChildren) {
          if (position !== undefined) {
            yield* step((folders, userId) =>
              folders.addFolderMember(userId, parentId, {
                id: childId,
                type: "folder",
                position,
              }),
            );
          }
          yield* step((folders, userId) =>
            folders.updateFolder(userId, childId, {
              parent_id: parentId,
              updated_at: Date.now(),
            }),
          );
        }
        yield* step((folders, userId) => folders.deleteFolder(userId, id));
        for (const folder of listedIn) {
          yield* step((folders, userId) =>
            folders.deleteFolderMember(userId, folder.id, id),
          );
        }
      }),
    );
  }

  getTagFolders(): Promise<TagFolder[]> {
    return this.withRpcReadSignal((signal) =>
      runRpcRead(
        Effect.gen({ self: this }, function* () {
          const user = yield* cacheRead(() =>
            this.deps.services.auth.getCurrentUser(),
          );
          if (!user) return [];
          return yield* cacheRead((readSignal) =>
            this.deps.storage.tagPicker.getAll(user.uid, {
              signal: readSignal,
            }),
          );
        }).pipe(
          Effect.tapError((error) =>
            Effect.sync(() => {
              if (signal.aborted) return;
              this.deps.services.errorHandling.captureError(error, {
                context: "tag-picker:get-tag-folders",
                errorClass: "yellow",
              });
            }),
          ),
        ),
        signal,
      ),
    );
  }

  searchUserTags(
    params: SearchUserTagsParams = {},
  ): Promise<SearchUserTagsResult> {
    return this.withRpcReadSignal((signal) =>
      runRpcRead(
        Effect.gen({ self: this }, function* () {
          const userId = yield* Effect.tryPromise({
            try: () => this.requireCurrentUserId(),
            catch: (error) => error,
          });
          if (signal.aborted) return yield* Effect.interrupt;
          return yield* Effect.tryPromise({
            try: (readSignal) =>
              this.deps.storage.tagPicker.searchUserTags(userId, params, {
                signal: readSignal,
              }),
            catch: (error) => error,
          });
        }).pipe(
          Effect.tapError((error) =>
            Effect.sync(() => {
              if (signal.aborted) return;
              this.deps.services.errorHandling.captureError(error, {
                context: "tag-picker:search-user-tags",
                errorClass: "yellow",
              });
            }),
          ),
        ),
        signal,
      ),
    );
  }

  /**
   * A move adds the item to the target before it leaves the source. A stop
   * between them leaves the item in both folders, and the same move again
   * completes it.
   */
  reorderFolderChild(params: {
    expectedUserId?: string;
    sourceLocationId: string | undefined;
    targetLocationId: string | undefined;
    reorderedEntity: {
      id: string;
      type: FolderMemberType;
      newOrder: number;
    };
    isCopy?: boolean;
  }): Promise<void> {
    const { id, type, newOrder } = params.reorderedEntity;
    const { expectedUserId } = params;
    const askedSourceId = this.normalizeId(params.sourceLocationId);
    const askedTargetId = this.normalizeId(params.targetLocationId);
    return this.changeFolders("move-folder-member", expectedUserId, (step) =>
      Effect.gen(function* () {
        const all =
          type === "folder" || !askedTargetId
            ? yield* step((folders, userId) => folders.getAll(userId))
            : [];
        const targetId = askedTargetId ?? getRootFolderId(all);
        const sourceId = askedSourceId ?? targetId;
        if (!sourceId || !targetId) {
          return yield* Effect.fail(
            new Error("Root folder not found for reorder operation"),
          );
        }
        if (
          type === "folder" &&
          isInFolder(all, { folderId: targetId, outerFolderId: id })
        ) {
          return yield* Effect.fail(new Error(MOVE_INTO_ITSELF_MESSAGE));
        }
        const readTarget = step((folders, userId) =>
          folders.getFolder(userId, targetId),
        );
        if (!(yield* readTarget)) {
          return yield* Effect.fail(
            new Error(`Target folder ${targetId} not found`),
          );
        }
        const leavesSource =
          !(params.isCopy ?? !askedSourceId) && sourceId !== targetId;
        if (
          leavesSource &&
          !(yield* step((folders, userId) =>
            folders.getFolder(userId, sourceId),
          ))
        ) {
          return yield* Effect.fail(
            new Error(`Source folder ${sourceId} not found`),
          );
        }

        yield* step((folders, userId) =>
          folders.addFolderMember(userId, targetId, {
            id,
            type,
            position: newOrder,
          }),
        );
        if (type === "folder" && sourceId !== targetId) {
          yield* step((folders, userId) =>
            folders.updateFolder(userId, id, {
              parent_id: targetId,
              updated_at: Date.now(),
            }),
          );
        }
        if (!leavesSource) return;

        // An update of a folder that another device deleted gives no error.
        const target = yield* readTarget;
        if (!target?.members.some((member) => member.id === id)) {
          return yield* Effect.fail(
            new Error(`Target folder ${targetId} did not keep the moved item`),
          );
        }
        yield* step((folders, userId) =>
          folders.deleteFolderMember(userId, sourceId, id),
        );
      }),
    );
  }

  removeFolderMember(params: {
    expectedUserId?: string;
    folderId: string;
    memberId: string;
  }): Promise<void> {
    const { expectedUserId } = params;
    return this.changeFolders("remove-folder-member", expectedUserId, (step) =>
      step((folders, userId) =>
        folders.deleteFolderMember(userId, params.folderId, params.memberId),
      ),
    );
  }

  addViewToFolder(params: {
    folderId: string;
    viewId: string;
    position?: number;
  }): Promise<void> {
    return this.changeFolders("add-view-to-folder", undefined, (step) =>
      Effect.gen(function* () {
        const target = yield* step((folders, userId) =>
          folders.getFolder(userId, params.folderId),
        );
        if (!target) {
          return yield* Effect.fail(
            new Error(`Target folder ${params.folderId} not found`),
          );
        }
        yield* step((folders, userId) =>
          folders.addFolderMember(userId, params.folderId, {
            id: params.viewId,
            type: "view",
            position: params.position ?? getNextPosition(target),
          }),
        );
      }),
    );
  }
}
