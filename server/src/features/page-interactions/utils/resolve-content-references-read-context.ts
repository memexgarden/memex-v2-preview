import { runBoundaryEffect } from "~/features/core/utils/boundary-effect";
import type { GetContentReferencesInput } from "@app/common/features/page-interactions/handlers/types";
import type { ContentReferenceSharedNoteSource } from "@app/common/features/page-interactions/types";
import { isPublicSharedResourceAccessMode } from "../../core/utils/sharing-access";
import {
  buildSharedNoteSourceForContext,
  listEffectiveWriterGrants,
} from "./build-shared-note-source";
import type { GetContentReferencesContext } from "./content-references-types";
import { resolveContentIdWithinSharedScope } from "./shared-content-scope";

export async function resolveReadContext(params: {
  input: GetContentReferencesInput;
  deps: GetContentReferencesContext;
}): Promise<{
  userId: string;
  noteUserIds: string[];
  contentId: string;
  rootContentEntityId: string;
  isPublicShared: boolean;
  sharedNoteSource?: ContentReferenceSharedNoteSource;
}> {
  const sharedResourceId = params.input.sharedResourceId?.trim();
  const publicToken = params.input.publicToken?.trim();
  const publicNoteId = params.input.publicNoteId?.trim();
  if (publicNoteId) {
    const publicNote = await runBoundaryEffect(
      params.deps.storage.sharing.getPublicAnnotationById(publicNoteId),
    );
    if (!publicNote) {
      throw new Error("Public note not found");
    }

    return {
      userId: publicNote.owner_user_id,
      noteUserIds: [publicNote.owner_user_id],
      contentId: await resolveContentIdWithinSharedScope({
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
      const sharedResource = await runBoundaryEffect(
        params.deps.storage.sharing.getSharedResourceById(sharedResourceId),
      );
      if (
        !sharedResource ||
        sharedResource.resource_type !== "library_entry" ||
        typeof sharedResource.resource_id !== "string"
      ) {
        throw new Error("Shared note source not found");
      }

      const isOwner = sharedResource.owner_user_id === params.deps.userId;
      const activeGrant =
        !params.deps.userId || isOwner
          ? null
          : await runBoundaryEffect(
              params.deps.storage.sharing.getActiveGrant({
                sharedResourceId,
                granteeUserId: params.deps.userId,
              }),
            );
      if (
        !isOwner &&
        !activeGrant &&
        !isPublicSharedResourceAccessMode(sharedResource.access_mode)
      ) {
        throw new Error("Shared note source not found");
      }

      const writerGrants = await listEffectiveWriterGrants({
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
        contentId: await resolveContentIdWithinSharedScope({
          deps: params.deps,
          requestedContentId: params.input.contentId,
          rootContentEntityId: sharedResource.resource_id,
          ownerUserId: sharedResource.owner_user_id,
          noteUserIds,
        }),
        rootContentEntityId: sharedResource.resource_id,
        isPublicShared: true,
        sharedNoteSource: await buildSharedNoteSourceForContext({
          deps: params.deps,
          sharedResource,
          currentUserGrant: activeGrant,
        }),
      };
    }

    if (!params.deps.userId) {
      throw new Error("User ID is required");
    }

    return {
      userId: params.deps.userId,
      noteUserIds: [params.deps.userId],
      contentId: params.input.contentId,
      rootContentEntityId: params.input.contentId,
      isPublicShared: false,
    };
  }

  const sharedAccess =
    await params.deps.sharingAccessWorkflow.resolvePublicSharedAccessContext({
      deps: params.deps,
      publicToken,
    });
  if (sharedAccess.resourceType !== "library_entry") {
    throw new Error("Public token is not valid for reference access");
  }
  if (sharedResourceId && sharedResourceId !== sharedAccess.sharedResourceId) {
    throw new Error("Requested content is outside the shared scope");
  }
  const sharedResource = await runBoundaryEffect(
    params.deps.storage.sharing.getSharedResourceById(
      sharedAccess.sharedResourceId,
    ),
  );
  if (
    !sharedResource ||
    sharedResource.resource_type !== "library_entry" ||
    typeof sharedResource.resource_id !== "string"
  ) {
    throw new Error("Shared note source not found");
  }
  const isOwner =
    params.deps.userId != null &&
    sharedResource.owner_user_id === params.deps.userId;
  const activeGrant =
    params.deps.userId != null && !isOwner
      ? await runBoundaryEffect(
          params.deps.storage.sharing.getActiveGrant({
            sharedResourceId: sharedAccess.sharedResourceId,
            granteeUserId: params.deps.userId,
          }),
        )
      : null;
  const writerGrants = await listEffectiveWriterGrants({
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
    contentId: await resolveContentIdWithinSharedScope({
      deps: params.deps,
      requestedContentId: params.input.contentId,
      rootContentEntityId: sharedAccess.rootContentEntityId,
      ownerUserId: sharedAccess.ownerUserId,
      noteUserIds,
    }),
    rootContentEntityId: sharedAccess.rootContentEntityId,
    isPublicShared: true,
    sharedNoteSource: await buildSharedNoteSourceForContext({
      deps: params.deps,
      sharedResource,
      currentUserGrant: activeGrant,
    }),
  };
}
