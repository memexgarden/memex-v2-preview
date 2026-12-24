import { Effect } from "effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import type {
  BackgroundModuleDeps,
  BackgroundModuleRemoteInterface,
} from "@/features/core/live/background-worker/common";
import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import type {
  TagPickerBackgroundRemoteInterface,
  TagPickerEvent,
  TagFolder,
  FolderMember,
  SearchUserTagsParams,
  SearchUserTagsResult,
} from "../types";
import { DEFAULT_SPACE_BETWEEN } from "../utils/item-order";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import { TaskQueue } from "@/features/core/utils/tasks";
import { sleep } from "@/features/core/utils/sleep";
import { assertUserCanWrite } from "@app/common/features/core/utils/read-only-demo-error";
import type { TagPickerPreferencesStorage } from "../storage/tag-picker-preferences-storage";

export interface TagPickerBackgroundState {}

export interface Deps extends BackgroundModuleDeps {
  preferencesStorage: TagPickerPreferencesStorage;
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

  private storageQueue = new TaskQueue();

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

  private async ensureRootExists() {
    return;
  }

  private async getFolder(
    userId: string,
    folderId: string,
  ): Promise<TagFolder | null> {
    const folder = await this.deps.storage.tagPicker.getFolder(
      userId,
      folderId,
    );
    return folder;
  }

  async createFolder(
    name: string,
    parent_id: string,
    id?: string,
    position?: number,
  ): Promise<string> {
    return this.storageQueue.run(async () => {
      const userId = await this.requireCurrentUserId();
      const tagId = this.normalizeId(id) ?? generateUUID();
      assertUserCanWrite(userId);

      const now = Date.now();

      await this.deps.storage.tagPicker.createFolder(userId, {
        id: tagId,
        name,
        parent_id: parent_id,
        members: [],
        created_at: now,
        updated_at: now,
      });

      if (parent_id) {
        const parent = await this.getFolder(userId, parent_id);
        if (parent) {
          const nextPosition =
            position ??
            (parent.members.length > 0
              ? Math.max(...parent.members.map((c) => c.position)) +
                DEFAULT_SPACE_BETWEEN
              : DEFAULT_SPACE_BETWEEN);

          await this.deps.storage.tagPicker.addFolderMember(userId, parent_id, {
            id: tagId,
            type: "folder",
            position: nextPosition,
          });
          await this.deps.storage.tagPicker.updateFolder(userId, parent_id, {
            updated_at: now,
          });
        }
      }

      return tagId;
    });
  }

  async renameFolder(id: string, name: string): Promise<void> {
    return this.storageQueue.run(async () => {
      const userId = await this.requireCurrentUserId();
      assertUserCanWrite(userId);

      const now = Date.now();
      await this.deps.storage.tagPicker.updateFolder(userId, id, {
        name,
        updated_at: now,
      });
    });
  }

  async deleteFolder(id: string): Promise<void> {
    return this.storageQueue.run(async () => {
      const userId = await this.requireCurrentUserId();
      assertUserCanWrite(userId);

      const folderToDelete = await this.getFolder(userId, id);
      if (!folderToDelete) {
        throw new Error("Folder not found");
      }

      const parentFolder = folderToDelete.parent_id
        ? await this.getFolder(userId, folderToDelete.parent_id)
        : null;
      const now = Date.now();

      if (parentFolder) {
        await this.deps.storage.tagPicker.updateFolder(
          userId,
          parentFolder.id,
          {
            members: parentFolder.members.filter((member) => member.id !== id),
            updated_at: now,
          },
        );
      }

      await Promise.all(
        folderToDelete.members
          .filter((member) => member.type === "folder")
          .map((member) =>
            this.deps.storage.tagPicker.updateFolder(userId, member.id, {
              parent_id: "",
              updated_at: now,
            }),
          ),
      );

      await this.deps.storage.tagPicker.deleteFolder(userId, id);

      if (folderToDelete.parent_id && !parentFolder) {
        await this.deps.storage.tagPicker.deleteFolderMember(
          userId,
          folderToDelete.parent_id,
          id,
        );
      }
    });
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

  private async getRootFolderId(userId: string): Promise<string> {
    const folders = await this.deps.storage.tagPicker.getAll(userId);
    const rootFolder =
      folders.find(
        (folder) =>
          typeof folder.name === "string" &&
          folder.name.toLowerCase() === "root",
      ) ?? folders.find((folder) => !folder.parent_id);
    return rootFolder?.id || "";
  }

  async reorderFolderChild(params: {
    sourceLocationId: string | undefined;
    targetLocationId: string | undefined;
    reorderedEntity: {
      id: string;
      type: "folder" | "tag";
      newOrder: number;
    };
    isCopy?: boolean;
  }): Promise<void> {
    return this.storageQueue.run(async () => {
      const userId = await this.requireCurrentUserId();
      assertUserCanWrite(userId);

      const { sourceLocationId, targetLocationId, reorderedEntity, isCopy } =
        params;

      const normalizedSourceId = this.normalizeId(sourceLocationId);
      const normalizedTargetId = this.normalizeId(targetLocationId);

      const rootId = !normalizedTargetId
        ? await this.getRootFolderId(userId)
        : undefined;
      const sourceId = normalizedSourceId ?? normalizedTargetId ?? rootId;
      const targetId = normalizedTargetId ?? rootId;
      const now = Date.now();

      if (!sourceId || !targetId) {
        throw new Error("Root folder not found for reorder operation");
      }

      const shouldCopy = isCopy ?? !normalizedSourceId;

      const targetFolder = await this.getFolder(userId, targetId);
      let sourceFolder: TagFolder | null = null;
      if (!shouldCopy && sourceId !== targetId) {
        sourceFolder = await this.getFolder(userId, sourceId);
      }

      const actualTargetFolder = targetFolder;

      if (!actualTargetFolder) {
        throw new Error(`Target folder ${targetId} not found`);
      }

      if (!shouldCopy && sourceId !== targetId) {
        if (!sourceFolder) {
          throw new Error(`Source folder ${sourceId} not found`);
        }
        const tagPicker = this.deps.storage.tagPicker;
        await tagPicker.deleteFolderMember(
          userId,
          sourceId,
          reorderedEntity.id,
        );
        await tagPicker.addFolderMember(userId, targetId, {
          id: reorderedEntity.id,
          type: reorderedEntity.type,
          position: reorderedEntity.newOrder,
        });
        if (reorderedEntity.type === "folder") {
          await tagPicker.updateFolder(userId, reorderedEntity.id, {
            parent_id: targetId,
            updated_at: now,
          });
        }
        await Promise.all([
          this.deps.storage.tagPicker.updateFolder(userId, sourceId, {
            updated_at: now,
          }),
          this.deps.storage.tagPicker.updateFolder(userId, targetId, {
            updated_at: now,
          }),
        ]);
      } else {
        await this.deps.storage.tagPicker.addFolderMember(userId, targetId, {
          id: reorderedEntity.id,
          type: reorderedEntity.type,
          position: reorderedEntity.newOrder,
        });
        await this.deps.storage.tagPicker.updateFolder(userId, targetId, {
          updated_at: now,
        });

        // 5. Update parent_id in moved document (if it's a folder and we're moving it into a different parent)
        // This covers the isCopy case where sourceId !== targetId
        if (reorderedEntity.type === "folder" && sourceId !== targetId) {
          await this.deps.storage.tagPicker.updateFolder(
            userId,
            reorderedEntity.id,
            {
              parent_id: targetId,
              updated_at: now,
            },
          );
        }
      }
    });
  }

  async removeFolderMember(params: {
    folderId: string;
    memberId: string;
  }): Promise<void> {
    return this.storageQueue.run(async () => {
      const userId = await this.requireCurrentUserId();
      assertUserCanWrite(userId);

      const { folderId, memberId } = params;
      await this.deps.storage.tagPicker.deleteFolderMember(
        userId,
        folderId,
        memberId,
      );
      await this.deps.storage.tagPicker.updateFolder(userId, folderId, {
        updated_at: Date.now(),
      });
    });
  }

  async addViewToFolder(params: {
    folderId: string;
    viewId: string;
    position?: number;
  }): Promise<void> {
    return this.storageQueue.run(async () => {
      const userId = await this.requireCurrentUserId();
      assertUserCanWrite(userId);

      const targetFolder = await this.getFolder(userId, params.folderId);
      if (!targetFolder) {
        throw new Error(`Target folder ${params.folderId} not found`);
      }
      const position =
        params.position ??
        (targetFolder.members.length > 0
          ? Math.max(...targetFolder.members.map((member) => member.position)) +
            DEFAULT_SPACE_BETWEEN
          : DEFAULT_SPACE_BETWEEN);
      const now = Date.now();
      await this.deps.storage.tagPicker.addFolderMember(
        userId,
        params.folderId,
        { id: params.viewId, type: "view", position },
      );
      await this.deps.storage.tagPicker.updateFolder(userId, params.folderId, {
        updated_at: now,
      });
    });
  }
}
