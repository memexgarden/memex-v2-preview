import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { readEffect } from "~/features/core/utils/read-effect";
import type {
  GetContentReferencesContext,
  GetContentReferencesDeps,
} from "../utils/content-references-types";
import { filterPrivateSharedNotes } from "../utils/filter-private-shared-notes";
import {
  appendSharedNoteSource,
  mergeContentReferences,
} from "../utils/merge-content-references";
import { resolveReadContext } from "../utils/resolve-content-references-read-context";
import { resolveContentIdsWithinSharedScope } from "../utils/shared-content-scope";
import type {
  GetContentReferencesInput,
  GetContentReferencesOutput,
} from "@app/common/features/page-interactions/handlers/types";
import type { ContentReferences } from "@app/common/features/page-interactions/types";
import {
  isDeterministicUserOwnedContentType,
  mapUserOwnedContentIdDeterministic,
} from "@app/common/features/core/utils/content/content-id-policy";
import type { ContentEntityLookupRow } from "../storage/types";

function addPublicUserProfiles(
  references: ContentReferences,
  deps: GetContentReferencesContext,
): Effect.Effect<GetContentReferencesOutput, unknown> {
  return Effect.gen(function* () {
    const userIds = Array.from(
      new Set(
        references.contentEntities
          .map((entity) =>
            typeof entity.user_id === "string" ? entity.user_id : null,
          )
          .filter((id): id is string => id != null),
      ),
    );

    const userProfiles = yield* readEffect(() =>
      deps.storage.user.getPublicUserProfilesByIds(userIds),
    );
    return { ...references, userProfiles };
  });
}

type SharedNoteTarget = {
  userId: string;
  contentId: string;
};

function loadContentEntityLookupRow(params: {
  contentIds: string[];
  deps: GetContentReferencesContext;
}): Effect.Effect<ContentEntityLookupRow | null, unknown> {
  return Effect.gen(function* () {
    const contentIds = [
      ...new Set(params.contentIds.filter((id) => id.length > 0)),
    ];
    if (contentIds.length === 0) {
      return null;
    }

    const rows = yield* readEffect((signal) =>
      params.deps.storage.pageInteractions.listContentEntityLookupRows(
        contentIds,
        signal,
      ),
    );
    return (
      contentIds
        .map((contentId) => rows.find((row) => row.id === contentId))
        .find((row) => row != null) ?? null
    );
  });
}

function resolveSharedDeterministicNoteTargets(params: {
  context: Effect.Success<ReturnType<typeof resolveReadContext>>;
  deps: GetContentReferencesContext;
}): Effect.Effect<SharedNoteTarget[] | null, unknown> {
  return Effect.gen(function* () {
    const rootEntity = yield* loadContentEntityLookupRow({
      contentIds: [
        params.context.contentId,
        params.context.rootContentEntityId,
      ],
      deps: params.deps,
    });
    if (
      !rootEntity ||
      !isDeterministicUserOwnedContentType(rootEntity.type) ||
      typeof rootEntity.external_id !== "string" ||
      rootEntity.external_id.length === 0
    ) {
      return null;
    }

    const externalId = rootEntity.external_id;
    const targetsByKey = new Map<string, SharedNoteTarget>();
    const addTarget = (target: SharedNoteTarget) => {
      targetsByKey.set(`${target.userId}:${target.contentId}`, target);
    };

    addTarget({
      userId: rootEntity.user_id ?? params.context.userId,
      contentId: rootEntity.id,
    });

    const noteUserIds = [
      ...new Set([
        ...params.context.noteUserIds,
        ...(params.deps.userId ? [params.deps.userId] : []),
      ]),
    ];

    for (const userId of noteUserIds) {
      addTarget({
        userId,
        contentId: yield* readEffect(() =>
          mapUserOwnedContentIdDeterministic({
            userId,
            type: rootEntity.type,
            externalId,
          }),
        ),
      });
    }

    return [...targetsByKey.values()];
  });
}

function getReferencesForContentId(
  input: GetContentReferencesInput,
  deps: GetContentReferencesContext,
): Effect.Effect<GetContentReferencesOutput, unknown> {
  return Effect.gen(function* () {
    if (input.mode === "annotation-relationships") {
      const context = yield* resolveReadContext({ input, deps });
      const relationshipsByAnnotationId = yield* readEffect(() =>
        deps.storage.pageInteractions.getAnnotationRelationshipsForContentIds({
          requesterUserId: deps.userId ?? null,
          annotationIds: [context.contentId],
        }),
      );
      const references = relationshipsByAnnotationId[context.contentId] ?? {
        contentEntities: [],
        tagEntities: [],
        referencesByContentEntityId: {
          [context.contentId]: {
            contentEntityIds: [],
            tagIds: [],
          },
        },
      };

      return yield* addPublicUserProfiles(
        appendSharedNoteSource(references, context.sharedNoteSource),
        deps,
      );
    }

    const context = yield* resolveReadContext({ input, deps });
    let references: ContentReferences;
    if (context.isPublicShared) {
      const deterministicTargets = yield* resolveSharedDeterministicNoteTargets(
        {
          context,
          deps,
        },
      );
      const targets =
        deterministicTargets ??
        context.noteUserIds.map((noteUserId) => ({
          userId: noteUserId,
          contentId: context.contentId,
        }));

      references = mergeContentReferences(
        yield* Effect.forEach(
          targets,
          (target) =>
            readEffect(() =>
              deps.storage.pageInteractions.getReferencesForUserLibraryEntry(
                target.userId,
                target.contentId,
              ),
            ),
          { concurrency: "unbounded" },
        ),
      );
    } else {
      references = yield* readEffect(() =>
        deps.storage.pageInteractions.getReferencesForUserLibraryEntry(
          context.userId,
          context.rootContentEntityId,
        ),
      );
    }

    const visibleReferences = context.isPublicShared
      ? filterPrivateSharedNotes(references, deps.userId)
      : references;
    const referencesWithSharedSource = appendSharedNoteSource(
      visibleReferences,
      context.sharedNoteSource,
    );

    return context.isPublicShared
      ? yield* addPublicUserProfiles(referencesWithSharedSource, deps)
      : referencesWithSharedSource;
  });
}

function getReferencedContentForContentId(
  input: GetContentReferencesInput,
  deps: GetContentReferencesContext,
): Effect.Effect<GetContentReferencesOutput, unknown> {
  return Effect.gen(function* () {
    const context = yield* resolveReadContext({ input, deps });
    const references = yield* readEffect(() =>
      deps.storage.pageInteractions.getReferencedContentForUserLibraryEntry(
        context.userId,
        context.contentId,
      ),
    );
    if (!context.isPublicShared) {
      return references;
    }

    const visibleReferences = filterPrivateSharedNotes(references, deps.userId);
    if (context.contentId === context.rootContentEntityId) {
      return yield* addPublicUserProfiles(visibleReferences, deps);
    }

    const resolvedIds = yield* resolveContentIdsWithinSharedScope({
      deps,
      requestedContentIds: visibleReferences.contentEntities.map(
        (entity) => entity.id,
      ),
      rootContentEntityId: context.rootContentEntityId,
      ownerUserId: context.userId,
      noteUserIds: context.noteUserIds,
    });
    // An equivalent ID can resolve to a different entity in the share.
    const contentEntities = visibleReferences.contentEntities.filter(
      (entity) => resolvedIds.get(entity.id) === entity.id,
    );
    const tagIds = new Set(
      contentEntities.flatMap((entity) =>
        Array.isArray(entity.tag_ids) ? entity.tag_ids : [],
      ),
    );
    return yield* addPublicUserProfiles(
      {
        contentEntities,
        tagEntities: visibleReferences.tagEntities.filter((tag) =>
          tagIds.has(tag.id),
        ),
      },
      deps,
    );
  });
}

export class GetContentReferencesLogic extends Logic<
  GetContentReferencesDeps,
  Record<string, never>
> {
  constructor(deps: GetContentReferencesDeps) {
    super({ deps, initialState: {} });
  }

  getReferences({
    input,
    userId,
  }: {
    input: GetContentReferencesInput;
    userId: string | null;
  }) {
    return getReferencesForContentId(input, { ...this.deps, userId });
  }

  getReferencedContent({
    input,
    userId,
  }: {
    input: GetContentReferencesInput;
    userId: string | null;
  }) {
    return getReferencedContentForContentId(input, { ...this.deps, userId });
  }
}
