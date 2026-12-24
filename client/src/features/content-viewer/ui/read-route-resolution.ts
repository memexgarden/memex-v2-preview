import { Effect } from "effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type {
  SharedLinkUrlMode,
  SharedLinkUrlTarget,
} from "@app/common/features/core/utils/content/shared-link-url";

function getContentReferenceIds(entity: ContentEntity): string[] {
  if (!("reference_content_ids" in entity)) {
    return [];
  }
  return Array.from(
    new Set(
      (entity.reference_content_ids ?? [])
        .map((id: string) => id.trim())
        .filter((id) => id.length > 0),
    ),
  );
}
function isConcreteReaderContent(entity: ContentEntity): boolean {
  return entity.type !== "annotation" && entity.type !== "chatThread";
}
export type ReadRouteResolution =
  | {
      kind: "reader";
      contentId?: string;
      url?: string;
      selectorId?: string;
      mode: SharedLinkUrlMode;
      inviteToken?: string;
      publicNoteId?: string;
      sharedResourceId?: string;
    }
  | {
      kind: "ask";
      threadContentEntityId: string;
    };
function resolveReaderRouteContentId(params: {
  pageInteractions: OptionsContextType["bgModules"]["pageInteractions"];
  search: OptionsContextType["bgModules"]["search"];
  target: Extract<
    SharedLinkUrlTarget,
    {
      kind: "content";
    }
  >;
}): Effect.Effect<{ contentId: string; sharedResourceId?: string }, unknown> {
  return Effect.gen(function* () {
    const routeId = params.target.contentId;
    if (!params.target.inviteToken && !params.target.sharedResourceId) {
      const ownedContentId = yield* cacheRead(() =>
        params.pageInteractions.getCurrentUserContentIdForLibraryEntryId({
          libraryEntryId: routeId,
        }),
      );
      if (ownedContentId) {
        return { contentId: ownedContentId };
      }
      const [ownedEntity] = yield* cacheRead((signal) =>
        params.pageInteractions.getContentEntities(
          { contentIds: [routeId] },
          { signal },
        ),
      );
      if (ownedEntity) {
        return { contentId: ownedEntity.id };
      }
    }
    // This read records a visit on the server, so a started request gets no signal.
    const resource = yield* cacheRead(() =>
      params.search.getSharedResource(
        params.target.inviteToken
          ? { token: params.target.inviteToken }
          : params.target.sharedResourceId
            ? { sharedResourceId: params.target.sharedResourceId }
            : { libraryEntryId: routeId },
      ),
    );
    if (
      resource.resourceType !== "library_entry" ||
      resource.contentType === "chatThread"
    ) {
      return yield* Effect.fail(
        new Error("Reader route does not reference shared content"),
      );
    }
    if (
      routeId !== resource.libraryEntryId &&
      routeId !== resource.ownerLibraryEntryId &&
      routeId !== resource.contentId
    ) {
      return yield* Effect.fail(
        new Error("Reader route does not match the shared library entry"),
      );
    }
    return {
      contentId: resource.contentId,
      sharedResourceId: resource.sharedResourceId,
    };
  });
}
/** An interruption starts no further read. */
export function resolveReadRouteTarget(params: {
  pageInteractions: OptionsContextType["bgModules"]["pageInteractions"];
  search: OptionsContextType["bgModules"]["search"];
  target: Extract<
    SharedLinkUrlTarget,
    {
      kind: "content" | "externalUrl";
    }
  >;
}): Effect.Effect<ReadRouteResolution, unknown> {
  return Effect.gen(function* () {
    if (params.target.kind === "externalUrl") {
      return {
        kind: "reader",
        url: params.target.url,
        mode: params.target.mode,
        inviteToken: params.target.inviteToken,
      };
    }
    const resolvedRoute = yield* resolveReaderRouteContentId({
      pageInteractions: params.pageInteractions,
      search: params.search,
      target: params.target,
    });
    const contentId = resolvedRoute.contentId;
    let [entity] = yield* cacheRead((signal) =>
      params.pageInteractions.getContentEntities(
        {
          contentIds: [contentId],
          publicToken: params.target.inviteToken,
          sharedResourceId: resolvedRoute.sharedResourceId,
        },
        { signal },
      ),
    ).pipe(Effect.orElseSucceed(() => []));
    let publicNoteId: string | undefined;
    let sharedResourceId = resolvedRoute.sharedResourceId;
    if (!entity && !params.target.inviteToken) {
      const [publicNote] = yield* cacheRead((signal) =>
        params.pageInteractions.getContentEntities(
          {
            contentIds: [contentId],
            publicNoteId: contentId,
          },
          { signal },
        ),
      ).pipe(Effect.orElseSucceed(() => []));
      if (publicNote) {
        entity = publicNote;
        publicNoteId = contentId;
      }
    }
    if (!entity && !params.target.inviteToken) {
      const { sources } = yield* cacheRead((signal) =>
        params.search.listSharedNoteSourcesForContent(
          { contentId },
          { signal },
        ),
      );
      const sharedSource = sources
        .filter(
          (source) =>
            source.resourceType === "library_entry" &&
            source.resourceId === contentId,
        )
        .sort(
          (left, right) =>
            Date.parse(right.currentUserGrantCreatedAt) -
            Date.parse(left.currentUserGrantCreatedAt),
        )[0];
      if (sharedSource) {
        sharedResourceId = sharedSource.sharedResourceId;
        const [sharedEntity] = yield* cacheRead((signal) =>
          params.pageInteractions.getContentEntities(
            {
              contentIds: [contentId],
              sharedResourceId,
            },
            { signal },
          ),
        );
        entity = sharedEntity;
      }
    }
    if (!entity) {
      return {
        kind: "reader",
        contentId,
        mode: params.target.mode,
        inviteToken: params.target.inviteToken,
        publicNoteId,
      };
    }
    if (entity.type === "chatThread") {
      const referenceIds = getContentReferenceIds(entity);
      if (referenceIds.length !== 1) {
        return {
          kind: "ask",
          threadContentEntityId: entity.id,
        };
      }
      return {
        kind: "reader",
        contentId: referenceIds[0],
        mode: "ask",
        inviteToken: params.target.inviteToken,
        publicNoteId,
        sharedResourceId,
      };
    }
    if (entity.type !== "annotation") {
      return {
        kind: "reader",
        contentId: entity.id,
        mode: params.target.mode,
        inviteToken: params.target.inviteToken,
        publicNoteId,
        sharedResourceId,
      };
    }
    const { contentEntities: referenceEntities } = yield* cacheRead(() =>
      params.pageInteractions.getReferencedContentForContentId({
        contentId: entity.id,
        publicNoteId,
        publicToken: params.target.inviteToken,
        sharedResourceId,
      }),
    ).pipe(Effect.orElseSucceed(() => ({ contentEntities: [] })));
    const selector = referenceEntities.find(
      (candidate) => candidate.type === "selector",
    );
    if (selector?.type === "selector") {
      return {
        kind: "reader",
        contentId: selector.target_id,
        selectorId: selector.id,
        mode: params.target.mode,
        inviteToken: params.target.inviteToken,
        publicNoteId,
        sharedResourceId,
      };
    }
    const targetEntity = referenceEntities.find(isConcreteReaderContent);
    return {
      kind: "reader",
      contentId: targetEntity?.id ?? entity.id,
      mode: params.target.mode,
      inviteToken: params.target.inviteToken,
      publicNoteId,
      sharedResourceId,
    };
  });
}
