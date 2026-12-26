import { Effect } from "effect";
import { hashSecretToken } from "@app/common/features/core/utils/secret-token";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { readEffect } from "../../core/utils/read-effect";
import { isPublicSharedResourceAccessMode } from "../../core/utils/sharing-access";
import { isUuidString } from "./save-content-entity-shared";
import { isOpenThroughShare } from "./save-target-access";

type LibraryShareCheck = {
  deps: FunctionHandlerDeps;
  userId: string;
  contentId: string;
  input: { sharedResourceId?: string; publicToken?: string };
};

function findAuthorizedShares({
  deps,
  userId,
  contentId,
  input,
}: LibraryShareCheck) {
  return Effect.gen(function* () {
    const { sharing } = deps.storage;
    const id =
      typeof input.sharedResourceId === "string"
        ? input.sharedResourceId.trim()
        : "";
    const token =
      typeof input.publicToken === "string" ? input.publicToken.trim() : "";
    if (id && !isUuidString(id)) return [];

    if (token) {
      const hash = yield* readEffect(() =>
        hashSecretToken(deps.services.crypto, token),
      );
      const resource = yield* sharing.getSharedResourceByPublicTokenHash(hash);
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

export function canSaveSharedItem(
  check: LibraryShareCheck,
): Effect.Effect<boolean, unknown> {
  return Effect.gen(function* () {
    const { deps, userId, contentId } = check;
    for (const resource of yield* findAuthorizedShares(check)) {
      if (resource.resource_type !== "library_entry" || !resource.resource_id)
        continue;
      const root = yield* deps.storage.sharing.getShareableContentEntityById({
        ownerUserId: resource.owner_user_id,
        contentEntityId: resource.resource_id,
      });
      if (!root) continue;
      const inScope =
        yield* deps.sharingAccessWorkflow.isContentIdWithinSharedLibraryEntryReadScope(
          {
            deps,
            rootContentEntityId: root.id,
            rootContentType: root.content_type,
            requestedContentId: contentId,
          },
        );
      if (inScope) return true;
    }
    return yield* isOpenThroughShare({ deps, userId }, contentId);
  });
}
