import type {
  GetContentEntitiesInput,
  GetContentEntitiesOutput,
} from "@app/common/features/page-interactions/handlers/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { FunctionHandlerDeps } from "~/features/core/handlers/types";
import { hydrateContentEntityBodies } from "../../core/utils/hydrate-content-entity-bodies";
import { isPublicSharedResourceAccessMode } from "../../core/utils/sharing-access";
import { normalizeWebContentEntitiesForResponse } from "./normalize-web-content-entity";

export type GetContentEntitiesDeps = {
  storage: Pick<
    FunctionHandlerDeps["storage"],
    "contentBodies" | "pageInteractions" | "sharing"
  >;
  services: Pick<FunctionHandlerDeps["services"], "crypto">;
  sharingAccessWorkflow: Pick<
    FunctionHandlerDeps["sharingAccessWorkflow"],
    | "isContentIdWithinSharedLibraryEntryReadScope"
    | "resolvePublicSharedAccessContext"
  >;
};

type GetContentEntitiesContext = GetContentEntitiesDeps &
  Pick<FunctionHandlerDeps, "userId"> & { signal?: AbortSignal };

// Stored page HTML and media transcripts load only when the caller asks.
function loadRequestedBodies(
  entities: ContentEntity[],
  input: GetContentEntitiesInput,
  deps: GetContentEntitiesContext,
): Promise<ContentEntity[]> {
  return hydrateContentEntityBodies({
    contentBodies: deps.storage.contentBodies,
    entities,
    bodies: {
      html: input.includeHtml === true,
      transcripts: input.includeTranscript === true,
    },
    keepHtml: true,
    signal: deps.signal,
  });
}

export async function getContentEntities(
  input: GetContentEntitiesInput,
  deps: GetContentEntitiesContext,
): Promise<GetContentEntitiesOutput> {
  deps.signal?.throwIfAborted();
  const publicToken = input.publicToken?.trim();
  const publicNoteId = input.publicNoteId?.trim();
  const sharedResourceId = input.sharedResourceId?.trim();
  if (publicNoteId) {
    const publicNote =
      await deps.storage.sharing.getPublicAnnotationById(publicNoteId);
    deps.signal?.throwIfAborted();
    if (!publicNote) {
      return [];
    }

    const requestedContentIds = [...new Set(input.contentIds)];
    const requestedContentId = requestedContentIds[0];
    if (requestedContentIds.length !== 1 || !requestedContentId) {
      throw new Error("Requested content is outside the public note scope");
    }

    if (requestedContentId !== publicNote.id) {
      const references =
        await deps.storage.pageInteractions.getReferencedContentForUserLibraryEntry(
          publicNote.owner_user_id,
          publicNote.id,
        );
      deps.signal?.throwIfAborted();
      const referencedEntity = references.contentEntities.find(
        (entity) => entity.id === requestedContentId,
      );
      if (
        !referencedEntity ||
        (referencedEntity.type === "annotation" &&
          referencedEntity.private === true)
      ) {
        throw new Error("Requested content is outside the public note scope");
      }

      return normalizeWebContentEntitiesForResponse([referencedEntity], {
        includeHtml: false,
      });
    }

    const entities = await loadRequestedBodies(
      await deps.storage.pageInteractions.getDirectContentEntitiesByIds(
        [requestedContentId],
        {
          user_id: publicNote.owner_user_id,
          includeHtml: input.includeHtml,
        },
      ),
      input,
      deps,
    );

    return normalizeWebContentEntitiesForResponse(entities, {
      includeHtml: input.includeHtml === true,
    });
  }

  if (!publicToken) {
    if (sharedResourceId) {
      const sharedResource =
        await deps.storage.sharing.getSharedResourceById(sharedResourceId);
      deps.signal?.throwIfAborted();
      if (
        !sharedResource ||
        sharedResource.resource_type !== "library_entry" ||
        typeof sharedResource.resource_id !== "string"
      ) {
        throw new Error("Shared library entry not found");
      }

      const isOwner = sharedResource.owner_user_id === deps.userId;
      const activeGrant =
        !deps.userId || isOwner
          ? null
          : await deps.storage.sharing.getActiveGrant({
              sharedResourceId,
              granteeUserId: deps.userId,
            });
      deps.signal?.throwIfAborted();
      if (
        !isOwner &&
        !activeGrant &&
        !isPublicSharedResourceAccessMode(sharedResource.access_mode)
      ) {
        throw new Error("Shared library entry not found");
      }

      const requestedContentIds = [...new Set(input.contentIds)];
      const requestedContentId = requestedContentIds[0];
      if (requestedContentIds.length !== 1 || !requestedContentId) {
        throw new Error("Requested content is outside the shared scope");
      }

      if (requestedContentId === sharedResource.resource_id) {
        const entities = await loadRequestedBodies(
          await deps.storage.pageInteractions.getContentEntitiesByIds(
            [sharedResource.resource_id],
            {
              user_id: sharedResource.owner_user_id,
              includeHtml: input.includeHtml,
            },
          ),
          input,
          deps,
        );

        return normalizeWebContentEntitiesForResponse(entities, {
          includeHtml: input.includeHtml === true,
        });
      }

      const contentEntity =
        await deps.storage.sharing.getShareableContentEntityById({
          ownerUserId: sharedResource.owner_user_id,
          contentEntityId: sharedResource.resource_id,
        });
      deps.signal?.throwIfAborted();
      if (
        !contentEntity ||
        !(await deps.sharingAccessWorkflow.isContentIdWithinSharedLibraryEntryReadScope(
          {
            deps,
            rootContentEntityId: contentEntity.id,
            rootContentType: contentEntity.content_type,
            requestedContentId,
          },
        ))
      ) {
        throw new Error("Requested content is outside the shared scope");
      }

      deps.signal?.throwIfAborted();
      const entities = await loadRequestedBodies(
        await deps.storage.pageInteractions.getDirectContentEntitiesByIds(
          [requestedContentId],
          {
            user_id: sharedResource.owner_user_id,
            includeHtml: input.includeHtml,
          },
        ),
        input,
        deps,
      );

      return normalizeWebContentEntitiesForResponse(entities, {
        includeHtml: input.includeHtml === true,
      });
    }

    if (!deps.userId) {
      return [];
    }

    const libraryEntities =
      await deps.storage.pageInteractions.getContentEntitiesByIds(
        input.contentIds,
        {
          user_id: deps.userId,
          includeHtml: input.includeHtml,
        },
      );
    deps.signal?.throwIfAborted();
    // Transcript reads also cover the caller's own rows and the shared
    // content outside their library (posts read without saving them), the
    // rows the client's direct read returned before transcripts moved to
    // object storage.
    const libraryEntityIds = new Set(
      libraryEntities.map((entity) => entity.id),
    );
    const outsideLibraryIds =
      input.includeTranscript === true
        ? input.contentIds.filter((id) => !libraryEntityIds.has(id))
        : [];
    const outsideLibraryEntities =
      outsideLibraryIds.length > 0
        ? await deps.storage.pageInteractions.getDirectContentEntitiesByIds(
            outsideLibraryIds,
            {
              user_id: deps.userId,
              includeHtml: input.includeHtml,
            },
          )
        : [];
    const entityById = new Map(
      [...libraryEntities, ...outsideLibraryEntities].map((entity) => [
        entity.id,
        entity,
      ]),
    );
    return loadRequestedBodies(
      outsideLibraryEntities.length > 0
        ? input.contentIds.flatMap((id) => {
            const entity = entityById.get(id);
            return entity ? [entity] : [];
          })
        : libraryEntities,
      input,
      deps,
    );
  }

  const sharedAccess =
    await deps.sharingAccessWorkflow.resolvePublicSharedAccessContext({
      deps,
      publicToken,
    });
  deps.signal?.throwIfAborted();
  if (sharedAccess.resourceType !== "library_entry") {
    throw new Error("Public token is not valid for content entity access");
  }
  if (sharedResourceId && sharedResourceId !== sharedAccess.sharedResourceId) {
    throw new Error("Requested content is outside the shared scope");
  }

  const requestedContentIds = [...new Set(input.contentIds)];
  const requestedContentId = requestedContentIds[0];
  if (requestedContentIds.length !== 1 || !requestedContentId) {
    throw new Error("Requested content is outside the shared scope");
  }

  if (requestedContentId === sharedAccess.rootContentEntityId) {
    const entities = await loadRequestedBodies(
      await deps.storage.pageInteractions.getContentEntitiesByIds(
        [sharedAccess.rootContentEntityId],
        {
          user_id: sharedAccess.ownerUserId,
          includeHtml: input.includeHtml,
        },
      ),
      input,
      deps,
    );

    return normalizeWebContentEntitiesForResponse(entities, {
      includeHtml: input.includeHtml === true,
    });
  }

  if (
    !(await deps.sharingAccessWorkflow.isContentIdWithinSharedLibraryEntryReadScope(
      {
        deps,
        rootContentEntityId: sharedAccess.rootContentEntityId,
        rootContentType: sharedAccess.contentType,
        requestedContentId,
      },
    ))
  ) {
    throw new Error("Requested content is outside the shared scope");
  }

  deps.signal?.throwIfAborted();
  const entities = await loadRequestedBodies(
    await deps.storage.pageInteractions.getDirectContentEntitiesByIds(
      [requestedContentId],
      {
        user_id: sharedAccess.ownerUserId,
        includeHtml: input.includeHtml,
      },
    ),
    input,
    deps,
  );

  return normalizeWebContentEntitiesForResponse(entities, {
    includeHtml: input.includeHtml === true,
  });
}
