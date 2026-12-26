import { Cause, Effect } from "effect";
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
/**
 * The reads that a plain page needs run a second time after a failure. A
 * short failure then does not stop the page, only a lasting one does.
 */
const withRetry = <A>(read: Effect.Effect<A, unknown>) =>
  Effect.retry(read, { times: 1 });
export type ReadRouteOpening = {
  resolution: ReadRouteResolution;
  contentEntity?: ContentEntity;
  /** Known only when the route names the user's own library entry. */
  ownEntryId?: string;
};
type ReadEntity = (
  scope: Omit<
    Parameters<
      OptionsContextType["bgModules"]["pageInteractions"]["getContentEntities"]
    >[0],
    "includeHtml"
  >,
) => Effect.Effect<ContentEntity | undefined, unknown>;
const NOT_FOUND = Symbol("route id not found");
function requireFound<A>(
  read: Effect.Effect<A | null | undefined, unknown>,
): Effect.Effect<A, unknown> {
  return Effect.flatMap(read, (found) =>
    found == null ? Effect.fail(NOT_FOUND) : Effect.succeed(found),
  );
}
/**
 * A card opens the content and a copied link the library entry. The id does
 * not tell which one it is, so both reads start and the first match wins.
 */
function findOwnContent(params: {
  pageInteractions: OptionsContextType["bgModules"]["pageInteractions"];
  readEntity: ReadEntity;
  routeId: string;
}): Effect.Effect<
  { contentId: string; entity?: ContentEntity; ownEntryId?: string } | null,
  unknown
> {
  const { pageInteractions, readEntity, routeId } = params;
  return Effect.race(
    requireFound(withRetry(readEntity({ contentIds: [routeId] }))).pipe(
      Effect.map((entity) => ({ contentId: entity.id, entity })),
    ),
    requireFound(
      withRetry(
        cacheRead(() =>
          pageInteractions.getCurrentUserContentIdForLibraryEntryId({
            libraryEntryId: routeId,
          }),
        ),
      ),
    ).pipe(Effect.map((contentId) => ({ contentId, ownEntryId: routeId }))),
  ).pipe(
    Effect.catchCause((cause) => {
      // One read can find nothing while the other one fails.
      const reasons = cause.reasons.filter(
        (reason) => !Cause.isFailReason(reason) || reason.error !== NOT_FOUND,
      );
      return reasons.length === 0
        ? Effect.succeed(null)
        : Effect.failCause(Cause.fromReasons(reasons));
    }),
  );
}
function resolveReaderRouteContentId(params: {
  pageInteractions: OptionsContextType["bgModules"]["pageInteractions"];
  search: OptionsContextType["bgModules"]["search"];
  readEntity: ReadEntity;
  target: Extract<
    SharedLinkUrlTarget,
    {
      kind: "content";
    }
  >;
  reportFailure: (error: unknown) => void;
}): Effect.Effect<
  {
    contentId: string;
    entity?: ContentEntity;
    ownEntryId?: string;
    sharedResourceId?: string;
  } | null,
  unknown
> {
  return Effect.gen(function* () {
    const routeId = params.target.contentId;
    if (!params.target.inviteToken && !params.target.sharedResourceId) {
      const own = yield* findOwnContent({
        pageInteractions: params.pageInteractions,
        readEntity: params.readEntity,
        routeId,
      });
      if (own) {
        return own;
      }
    }
    const readSharedRoute = Effect.gen(function* () {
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
    return yield* readSharedRoute.pipe(
      Effect.tapError((error) =>
        Effect.sync(() => params.reportFailure(error)),
      ),
      Effect.orElseSucceed(() => null),
    );
  });
}
/**
 * An interruption starts no further read. A failed read fails the route,
 * because without its answer a chat or an annotation looks like a plain page.
 */
export function resolveReadRouteTarget(params: {
  pageInteractions: OptionsContextType["bgModules"]["pageInteractions"];
  search: OptionsContextType["bgModules"]["search"];
  includeHtml: boolean;
  target: Extract<
    SharedLinkUrlTarget,
    {
      kind: "content" | "externalUrl";
    }
  >;
  /** For a shared link that cannot be read. The plain reader still opens. */
  reportFailure: (error: unknown) => void;
}): Effect.Effect<ReadRouteOpening, unknown> {
  const readEntity: ReadEntity = (scope) =>
    cacheRead((signal) =>
      params.pageInteractions.getContentEntities(
        { ...scope, includeHtml: params.includeHtml },
        { signal },
      ),
    ).pipe(Effect.map((entities) => entities.at(0)));
  return Effect.gen(function* () {
    if (params.target.kind === "externalUrl") {
      return {
        resolution: {
          kind: "reader",
          url: params.target.url,
          mode: params.target.mode,
          inviteToken: params.target.inviteToken,
        },
      };
    }
    const resolvedRoute = yield* resolveReaderRouteContentId({
      pageInteractions: params.pageInteractions,
      search: params.search,
      readEntity,
      target: params.target,
      reportFailure: params.reportFailure,
    });
    if (!resolvedRoute) {
      // The reader loads the content itself and shows why it cannot open it.
      return {
        resolution: {
          kind: "reader",
          contentId: params.target.contentId,
          mode: params.target.mode,
          inviteToken: params.target.inviteToken,
          sharedResourceId: params.target.sharedResourceId,
        },
      };
    }
    const { contentId, ownEntryId } = resolvedRoute;
    let entity =
      resolvedRoute.entity ??
      (yield* withRetry(
        readEntity({
          contentIds: [contentId],
          publicToken: params.target.inviteToken,
          sharedResourceId: resolvedRoute.sharedResourceId,
        }),
      ));
    let publicNoteId: string | undefined;
    let sharedResourceId = resolvedRoute.sharedResourceId;
    if (!entity && !params.target.inviteToken) {
      const publicNote = yield* readEntity({
        contentIds: [contentId],
        publicNoteId: contentId,
      });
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
        entity = yield* readEntity({
          contentIds: [contentId],
          sharedResourceId,
        });
      }
    }
    if (!entity) {
      return {
        resolution: {
          kind: "reader",
          contentId,
          mode: params.target.mode,
          inviteToken: params.target.inviteToken,
          publicNoteId,
        },
        ownEntryId,
      };
    }
    if (entity.type === "chatThread") {
      const referenceIds = getContentReferenceIds(entity);
      if (referenceIds.length !== 1) {
        return {
          resolution: {
            kind: "ask",
            threadContentEntityId: entity.id,
          },
        };
      }
      return {
        resolution: {
          kind: "reader",
          contentId: referenceIds[0],
          mode: "ask",
          inviteToken: params.target.inviteToken,
          publicNoteId,
          sharedResourceId,
        },
      };
    }
    if (entity.type !== "annotation") {
      return {
        resolution: {
          kind: "reader",
          contentId: entity.id,
          mode: params.target.mode,
          inviteToken: params.target.inviteToken,
          publicNoteId,
          sharedResourceId,
        },
        contentEntity: entity,
        ownEntryId,
      };
    }
    const note = entity;
    const { contentEntities: referenceEntities } = yield* cacheRead((signal) =>
      params.pageInteractions.getReferencedContentForContentId(
        {
          contentId: note.id,
          publicNoteId,
          publicToken: params.target.inviteToken,
          sharedResourceId,
        },
        { signal },
      ),
    );
    const selector = referenceEntities.find(
      (candidate) => candidate.type === "selector",
    );
    if (selector?.type === "selector") {
      return {
        resolution: {
          kind: "reader",
          contentId: selector.target_id,
          selectorId: selector.id,
          mode: params.target.mode,
          inviteToken: params.target.inviteToken,
          publicNoteId,
          sharedResourceId,
        },
      };
    }
    const targetEntity = referenceEntities.find(isConcreteReaderContent);
    return {
      resolution: {
        kind: "reader",
        contentId: targetEntity?.id ?? note.id,
        mode: params.target.mode,
        inviteToken: params.target.inviteToken,
        publicNoteId,
        sharedResourceId,
      },
    };
  });
}
