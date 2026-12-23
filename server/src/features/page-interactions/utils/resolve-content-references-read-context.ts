import { Effect } from "effect";
import type { GetContentReferencesInput } from "@app/common/features/page-interactions/handlers/types";
import type { ContentReferenceSharedNoteSource } from "@app/common/features/page-interactions/types";
import { readEffect } from "~/features/core/utils/read-effect";
import { isPublicSharedResourceAccessMode } from "../../core/utils/sharing-access";
import {
  buildSharedNoteSourceForContext,
  listEffectiveWriterGrants,
} from "./build-shared-note-source";
import type { GetContentReferencesContext } from "./content-references-types";
import { resolveContentIdWithinSharedScope } from "./shared-content-scope";

export function resolveReadContext(params: {
  input: GetContentReferencesInput;
  deps: GetContentReferencesContext;
}): Effect.Effect<
  {
    userId: string;
    noteUserIds: string[];
    contentId: string;
    rootContentEntityId: string;
    isPublicShared: boolean;
    sharedNoteSource?: ContentReferenceSharedNoteSource;
  },
  unknown
> {
  return Effect.gen(function* () {
    const requesterId = params.deps.userId;
    const sharedResourceId = params.input.sharedResourceId?.trim();
    const publicToken = params.input.publicToken?.trim();
    const publicNoteId = params.input.publicNoteId?.trim();
    if (publicNoteId) {
      const publicNote = yield* readEffect((signal) =>
        params.deps.storage.sharing.getPublicAnnotationById(
          publicNoteId,
          signal,
        ),
      );
      if (!publicNote) {
        return yield* Effect.fail(new Error("Public note not found"));
      }

      return {
        userId: publicNote.owner_user_id,
        noteUserIds: [publicNote.owner_user_id],
        contentId: yield* resolveContentIdWithinSharedScope({
          deps: params.deps,
          requestedContentId: params.input.contentId,
          rootContentEntityId: publicNote.id,
          ownerUserId: publicNote.owner_user_id,
          noteUserIds: [publicNote.owner_user_id],
        }),
        rootContentEntityId: publicNote.id,
        isPublicShared: true,
      };
    }

    if (!publicToken) {
      if (sharedResourceId) {
        const sharedResource = yield* readEffect((signal) =>
          params.deps.storage.sharing.getSharedResourceById(
            sharedResourceId,
            signal,
          ),
        );
        if (
          !sharedResource ||
          sharedResource.resource_type !== "library_entry" ||
          typeof sharedResource.resource_id !== "string"
        ) {
          return yield* Effect.fail(new Error("Shared note source not found"));
        }

        const isOwner = sharedResource.owner_user_id === requesterId;
        const activeGrant =
          !requesterId || isOwner
            ? null
            : yield* readEffect((signal) =>
                params.deps.storage.sharing.getActiveGrant(
                  {
                    sharedResourceId,
                    granteeUserId: requesterId,
                  },
                  signal,
                ),
              );
        if (
          !isOwner &&
          !activeGrant &&
          !isPublicSharedResourceAccessMode(sharedResource.access_mode)
        ) {
          return yield* Effect.fail(new Error("Shared note source not found"));
        }

        const writerGrants = yield* listEffectiveWriterGrants({
          deps: params.deps,
          sharedResource,
        });
        const noteUserIds = [
          ...new Set([
            sharedResource.owner_user_id,
            ...writerGrants.map((grant) => grant.grantee_user_id),
          ]),
        ];

        return {
          userId: sharedResource.owner_user_id,
          noteUserIds,
          contentId: yield* resolveContentIdWithinSharedScope({
            deps: params.deps,
            requestedContentId: params.input.contentId,
            rootContentEntityId: sharedResource.resource_id,
            ownerUserId: sharedResource.owner_user_id,
            noteUserIds,
          }),
          rootContentEntityId: sharedResource.resource_id,
          isPublicShared: true,
          sharedNoteSource: yield* buildSharedNoteSourceForContext({
            deps: params.deps,
            sharedResource,
            currentUserGrant: activeGrant,
          }),
        };
      }

      if (!requesterId) {
        return yield* Effect.fail(new Error("User ID is required"));
      }

      return {
        userId: requesterId,
        noteUserIds: [requesterId],
        contentId: params.input.contentId,
        rootContentEntityId: params.input.contentId,
        isPublicShared: false,
      };
    }

    const sharedAccess =
      // The first open of a link creates a grant. It finishes after a disconnect.
      yield* Effect.uninterruptible(
        Effect.tryPromise({
          try: () =>
            params.deps.sharingAccessWorkflow.resolvePublicSharedAccessContext({
              deps: params.deps,
              publicToken,
            }),
          catch: (error) => error,
        }),
      );
    if (sharedAccess.resourceType !== "library_entry") {
      return yield* Effect.fail(
        new Error("Public token is not valid for reference access"),
      );
    }
    if (
      sharedResourceId &&
      sharedResourceId !== sharedAccess.sharedResourceId
    ) {
      return yield* Effect.fail(
        new Error("Requested content is outside the shared scope"),
      );
    }
    const sharedResource = yield* readEffect((signal) =>
      params.deps.storage.sharing.getSharedResourceById(
        sharedAccess.sharedResourceId,
        signal,
      ),
    );
    if (
      !sharedResource ||
      sharedResource.resource_type !== "library_entry" ||
      typeof sharedResource.resource_id !== "string"
    ) {
      return yield* Effect.fail(new Error("Shared note source not found"));
    }
    const isOwner =
      requesterId != null && sharedResource.owner_user_id === requesterId;
    const activeGrant =
      requesterId != null && !isOwner
        ? yield* readEffect((signal) =>
            params.deps.storage.sharing.getActiveGrant(
              {
                sharedResourceId: sharedAccess.sharedResourceId,
                granteeUserId: requesterId,
              },
              signal,
            ),
          )
        : null;
    const writerGrants = yield* listEffectiveWriterGrants({
      deps: params.deps,
      sharedResource,
    });
    const noteUserIds = [
      ...new Set([
        sharedAccess.ownerUserId,
        ...writerGrants.map((grant) => grant.grantee_user_id),
      ]),
    ];

    return {
      userId: sharedAccess.ownerUserId,
      noteUserIds,
      contentId: yield* resolveContentIdWithinSharedScope({
        deps: params.deps,
        requestedContentId: params.input.contentId,
        rootContentEntityId: sharedAccess.rootContentEntityId,
        ownerUserId: sharedAccess.ownerUserId,
        noteUserIds,
      }),
      rootContentEntityId: sharedAccess.rootContentEntityId,
      isPublicShared: true,
      sharedNoteSource: yield* buildSharedNoteSourceForContext({
        deps: params.deps,
        sharedResource,
        currentUserGrant: activeGrant,
      }),
    };
  });
}
