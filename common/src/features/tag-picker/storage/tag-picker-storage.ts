import { Effect } from "effect";
import { readDatabase } from "../../core/storage/storage-read";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { assertAuthenticatedUserId } from "@app/common/features/core/database/auth-assertion";
import type { ClientStorageModuleDeps } from "@app/common/features/core/database/types";
import type { CommonJson } from "@app/common/features/core/database/database-client-types";
import type {
  TagFolder,
  FolderMember,
  SearchUserTagsParams,
  SearchUserTagsResult,
} from "@app/common/features/tag-picker/types";
import type { TagEntity } from "@app/common/features/page-interactions/types";
import { mapTagEntity } from "@app/common/features/core/utils/content/library-resource-snapshot";
import { getNowIso } from "@app/common/features/core/database/database-helpers";

type DynamicDatabaseRpc = (
  functionName: string,
  args: Record<string, unknown>,
) => {
  abortSignal(
    signal: AbortSignal,
  ): PromiseLike<{ data: unknown; error: { message: string } | null }>;
};

const toCommonJson = (value: unknown): CommonJson => value as CommonJson;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

function toStorageError(error: unknown, fallbackMessage: string): Error {
  if (error instanceof Error) {
    return error;
  }
  if (
    isRecord(error) &&
    typeof error.message === "string" &&
    error.message.trim().length > 0
  ) {
    return new Error(error.message, { cause: error });
  }
  return new Error(fallbackMessage, { cause: error });
}

function readTimestamp(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string") {
    const parsed = new Date(value).getTime();
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return Date.now();
}

const MEMBER_CHANGE_ATTEMPTS = 5;

export class TagPickerStorage {
  constructor(private readonly deps: ClientStorageModuleDeps) {}

  private mapRowToFolder(row: Record<string, unknown>): TagFolder {
    return {
      id: row.id as string,
      name: row.name as string,
      parent_id: (row.parent_id as string) ?? "",
      members: (row.members ?? []) as FolderMember[],
      created_at: readTimestamp(row.created_at),
      updated_at: readTimestamp(row.updated_at),
    } as TagFolder;
  }

  private mapLibraryResourceFolders(value: unknown): TagFolder[] {
    const payload = isRecord(value) ? value : {};
    const folders = Array.isArray(payload.tagFolders) ? payload.tagFolders : [];
    return folders.filter(isRecord).map((row) => this.mapRowToFolder(row));
  }

  getAll = (
    userId: string,
    options?: { signal?: AbortSignal },
  ): Promise<TagFolder[]> =>
    runBoundaryEffect(
      Effect.gen({ self: this }, function* () {
        assertAuthenticatedUserId(userId);
        const data = yield* readDatabase(() =>
          this.deps.storage.rpc("list_library_resources", {
            p_scope: { type: "user", userId },
          }),
        ).pipe(
          Effect.catchDefect((error) =>
            Effect.die(toStorageError(error, "Failed to load tag folders")),
          ),
        );
        if (!data) {
          return [];
        }
        return this.mapLibraryResourceFolders(data);
      }),
      options,
    );

  searchUserTags = (
    userId: string,
    params: SearchUserTagsParams = {},
    options?: { signal?: AbortSignal },
  ): Promise<SearchUserTagsResult> =>
    runBoundaryEffect(
      Effect.gen({ self: this }, function* () {
        assertAuthenticatedUserId(userId);
        const storage = this.deps.storage as typeof this.deps.storage & {
          rpc: DynamicDatabaseRpc;
        };
        const data = yield* readDatabase(() =>
          storage.rpc("search_user_tags", {
            p_query: params.query ?? "",
            p_limit: params.limit ?? 50,
            p_offset: params.offset ?? 0,
            p_include_hidden: params.includeHidden ?? false,
          }),
        ).pipe(
          Effect.catchDefect((error) =>
            Effect.die(toStorageError(error, "Failed to search user tags")),
          ),
        );
        const payload = isRecord(data) ? data : {};
        const rawTags = Array.isArray(payload.tags) ? payload.tags : [];
        const tags = rawTags
          .map((tag) => mapTagEntity(tag, { userId }))
          .filter((tag): tag is TagEntity => tag != null);
        return {
          tags,
          hasMore: payload.hasMore === true,
        };
      }),
      options,
    );

  createFolder = async (userId: string, folder: TagFolder): Promise<void> => {
    assertAuthenticatedUserId(userId);
    const { error } = await this.deps.storage.from("user_folders").upsert({
      id: folder.id,
      user_id: userId,
      name: folder.name,
      parent_id: folder.parent_id || null,
      members: toCommonJson(folder.members ?? []),
      created_at: getNowIso(folder.created_at),
      updated_at: getNowIso(folder.updated_at),
    });
    if (error) {
      throw error;
    }
  };

  updateFolder = async (
    userId: string,
    folderId: string,
    updates: Partial<TagFolder>,
  ): Promise<void> => {
    assertAuthenticatedUserId(userId);
    const { error } = await this.deps.storage
      .from("user_folders")
      .update({
        name: updates.name,
        parent_id: updates.parent_id === "" ? null : updates.parent_id,
        members: updates.members ? toCommonJson(updates.members) : undefined,
        updated_at: getNowIso(updates.updated_at),
      })
      .eq("id", folderId)
      .eq("user_id", userId);
    if (error) {
      throw error;
    }
  };

  deleteFolder = async (userId: string, folderId: string): Promise<void> => {
    assertAuthenticatedUserId(userId);
    const { error } = await this.deps.storage
      .from("user_folders")
      .delete()
      .eq("id", folderId)
      .eq("user_id", userId);
    if (error) {
      throw error;
    }
  };

  getFolder = async (
    userId: string,
    folderId: string,
  ): Promise<TagFolder | null> => {
    assertAuthenticatedUserId(userId);
    const { data, error } = await this.deps.storage
      .from("user_folders")
      .select("*")
      .eq("id", folderId)
      .or(`user_id.eq.${userId},user_id.is.null`)
      .maybeSingle();
    if (error) {
      throw toStorageError(error, "Failed to load tag folder");
    }
    return data ? this.mapRowToFolder(data) : null;
  };

  addFolderMember = (
    userId: string,
    folderId: string,
    member: FolderMember,
  ): Promise<void> =>
    this.changeFolderMembers({
      userId,
      folderId,
      change: (members) => [
        ...members.filter((m) => m.id !== member.id),
        member,
      ],
    });

  deleteFolderMember = (
    userId: string,
    folderId: string,
    memberId: string,
  ): Promise<void> =>
    this.changeFolderMembers({
      userId,
      folderId,
      change: (members) => members.filter((member) => member.id !== memberId),
    });

  /**
   * A folder stores its members as one value, and another device can write it
   * between the read and the write. The write then finds no row with the time
   * that was read, and the change starts again with the new members. A folder
   * that does not exist stays unchanged.
   */
  private changeFolderMembers(params: {
    userId: string;
    folderId: string;
    change: (members: FolderMember[]) => FolderMember[];
  }): Promise<void> {
    const { userId, folderId, change } = params;
    return runBoundaryEffect(
      Effect.gen({ self: this }, function* () {
        assertAuthenticatedUserId(userId);
        for (let attempt = 0; attempt < MEMBER_CHANGE_ATTEMPTS; attempt++) {
          const [folder] =
            (yield* readDatabase(() =>
              this.deps.storage
                .from("user_folders")
                .select("members, updated_at")
                .eq("id", folderId)
                .eq("user_id", userId),
            ).pipe(
              Effect.catchDefect((error) =>
                Effect.die(toStorageError(error, "Failed to load tag folder")),
              ),
            )) ?? [];
          if (!folder) return;
          const { data, error } = yield* Effect.promise(async () =>
            this.deps.storage
              .from("user_folders")
              .update({
                members: toCommonJson(
                  change((folder.members ?? []) as unknown as FolderMember[]),
                ),
                // A device clock can be behind the time of the row.
                updated_at: getNowIso(
                  Math.max(Date.now(), Date.parse(folder.updated_at) + 1),
                ),
              })
              .eq("id", folderId)
              .eq("user_id", userId)
              .eq("updated_at", folder.updated_at)
              .select("id"),
          );
          if (error) return yield* Effect.die(error);
          if (data.length > 0) return;
        }
        return yield* Effect.die(
          new Error("The folder changed on another device. Try again."),
        );
      }),
    );
  }
}
