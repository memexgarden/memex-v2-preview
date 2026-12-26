import { ContentEntityNotSavableError } from "../utils/content-entity-not-savable-error";
import type {
  LibraryEntrySaveInput,
  SaveUserLibraryEntryLogicInterface,
} from "./types";
import { Effect } from "effect";
import { attempt, attemptWrite } from "../../core/utils/attempt";
import { Logic } from "@app/common/features/core/logic/logic";
import type { SaveUserLibraryEntryOutput } from "@app/common/features/page-interactions/handlers/types";
import { isUuidString } from "@app/common/features/core/utils/content/content-id-policy";
import type { BackendLogicProps } from "../../core/handlers/types";
import type { SharingStorageInterface } from "../../sharing/storage/types";
import { hashSecretToken } from "@app/common/features/core/utils/secret-token";
import { readEffect } from "../../core/utils/read-effect";
import { isPublicSharedResourceAccessMode } from "../../core/utils/sharing-access";

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsePdfPageCount(
  metadata: Record<string, unknown> | null,
): number | null {
  const raw = metadata?.page_count;
  if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
    return Math.floor(raw);
  }
  if (typeof raw === "string" && /^[0-9]+$/.test(raw.trim())) {
    const parsed = Number.parseInt(raw.trim(), 10);
    return parsed > 0 ? parsed : null;
  }
  return null;
}

function isEntityAccessibleForLibrarySave(params: {
  entity: {
    type: string;
    user_id: string | null;
    metadata: unknown;
  };
  userId: string;
}): boolean {
  if (params.entity.user_id === params.userId) {
    return true;
  }

  const metadata = isPlainRecord(params.entity.metadata)
    ? params.entity.metadata
    : null;

  if (params.entity.type === "chatThread") {
    return false;
  }

  if (
    params.entity.type === "annotation" &&
    (metadata?.private === true || metadata?.private === "true")
  ) {
    return false;
  }

  if (
    params.entity.type === "web" &&
    params.entity.user_id != null &&
    metadata?.public_web_scope === "user-scoped-web"
  ) {
    return false;
  }

  return true;
}

type LibraryShareCheck = {
  userId: string;
  contentId: string;
  input: LibraryEntrySaveInput;
};

type SaveUserLibraryEntryLogicDeps = BackendLogicProps<
  "pageInteractions",
  "crypto"
> & {
  storage: {
    sharing: Pick<
      SharingStorageInterface,
      | "getSharedResourceByPublicTokenHash"
      | "getSharedResourceById"
      | "getActiveGrant"
      | "listGrantedChatsReferencing"
      | "getShareableContentEntityById"
    >;
  };
  isContentIdWithinSharedLibraryEntryReadScope: (params: {
    rootContentEntityId: string;
    rootContentType: string;
    requestedContentId: string;
  }) => Effect.Effect<boolean, unknown>;
  resolveLibrarySaveChargeMicros: (params: {
    userId: string;
    contentType: string;
    pdfPageCount: number | null;
  }) => Promise<number>;
};

export class SaveUserLibraryEntryLogic extends Logic<
  SaveUserLibraryEntryLogicDeps,
  Record<string, never>
> {
  constructor(deps: SaveUserLibraryEntryLogicDeps) {
    super({ deps, initialState: {} });
  }

  private findAuthorizedShares({
    userId,
    contentId,
    input,
  }: LibraryShareCheck) {
    return Effect.gen({ self: this }, function* () {
      const { sharing } = this.deps.storage;
      const id =
        typeof input.sharedResourceId === "string"
          ? input.sharedResourceId.trim()
          : "";
      const token =
        typeof input.publicToken === "string" ? input.publicToken.trim() : "";
      if (id && !isUuidString(id)) return [];

      if (token) {
        const hash = yield* readEffect(() =>
          hashSecretToken(this.deps.services.crypto, token),
        );
        const resource =
          yield* sharing.getSharedResourceByPublicTokenHash(hash);
        return resource &&
          (!id || resource.id === id) &&
          isPublicSharedResourceAccessMode(resource.access_mode)
          ? [resource]
          : [];
      }
      if (id) {
        const resource = yield* sharing.getSharedResourceById(id);
        if (!resource) return [];
        const allowed =
          resource.owner_user_id === userId ||
          isPublicSharedResourceAccessMode(resource.access_mode) ||
          (yield* sharing.getActiveGrant({
            sharedResourceId: id,
            granteeUserId: userId,
          }));
        return allowed ? [resource] : [];
      }

      // Opening a chat link while signed in stores a grant. Later saves send only the item ID.
      return yield* sharing.listGrantedChatsReferencing({
        granteeUserId: userId,
        contentId,
      });
    });
  }

  private canSaveSharedItem(
    check: LibraryShareCheck,
  ): Effect.Effect<boolean, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { deps } = this;
      for (const resource of yield* this.findAuthorizedShares(check)) {
        if (resource.resource_type !== "library_entry" || !resource.resource_id)
          continue;
        const root = yield* deps.storage.sharing.getShareableContentEntityById({
          ownerUserId: resource.owner_user_id,
          contentEntityId: resource.resource_id,
        });
        if (!root) continue;
        const inScope =
          yield* deps.isContentIdWithinSharedLibraryEntryReadScope({
            rootContentEntityId: root.id,
            rootContentType: root.content_type,
            requestedContentId: check.contentId,
          });
        if (inScope) return true;
      }
      return false;
    });
  }

  execute(
    params: Parameters<SaveUserLibraryEntryLogicInterface["execute"]>[0],
  ): Effect.Effect<SaveUserLibraryEntryOutput, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { input, userId } = params;
      if (!userId) {
        return yield* Effect.fail(new Error("Authentication required"));
      }

      const contentEntityId =
        typeof input?.contentEntityId === "string"
          ? input.contentEntityId.trim()
          : "";
      if (!isUuidString(contentEntityId)) {
        return yield* Effect.fail(
          new Error("contentEntityId must be a valid UUID"),
        );
      }

      const storage = this.deps.storage.pageInteractions;
      const entity = yield* attempt(() =>
        storage.getStoredContentEntity({
          contentEntityId,
        }),
      );
      if (!entity || !isEntityAccessibleForLibrarySave({ entity, userId })) {
        return yield* Effect.fail(new ContentEntityNotSavableError());
      }

      // Legacy web pages without a personal scope can be saved before a share exists.
      if (entity.user_id !== userId && entity.type !== "web") {
        const accessible = yield* storage.listAccessibleContentIds({
          userId,
          contentIds: [contentEntityId],
        });
        if (
          accessible.length === 0 &&
          !(yield* this.canSaveSharedItem({
            input,
            userId,
            contentId: contentEntityId,
          })) &&
          !(yield* params.isOpenThroughShare(userId, contentEntityId))
        ) {
          return yield* Effect.fail(new ContentEntityNotSavableError());
        }
      }

      const metadata = isPlainRecord(entity.metadata) ? entity.metadata : null;
      const chargeMicros = yield* attempt(() =>
        this.deps.resolveLibrarySaveChargeMicros({
          userId,
          contentType: entity.type,
          pdfPageCount:
            entity.type === "pdf" ? parsePdfPageCount(metadata) : null,
        }),
      );

      const { libraryId, isNew } = yield* attemptWrite(() =>
        storage.saveUserLibraryEntry({
          userId,
          contentEntityId,
          chargeMicros,
        }),
      );

      if (entity.type === "twitter" || entity.type === "linkedin") {
        yield* attemptWrite(() =>
          params.syncSocialTargets(
            contentEntityId,
            libraryId,
            entity.type === "twitter" &&
              entity.lifecycle_status === "indexing-done"
              ? (metadata ?? undefined)
              : undefined,
          ),
        );
      }
      yield* params.syncSearchContentUserIds(contentEntityId);

      return { libraryId, isNew };
    }).pipe(
      // A stop must not leave a new entry that search does not know.
      Effect.uninterruptible,
    );
  }
}
