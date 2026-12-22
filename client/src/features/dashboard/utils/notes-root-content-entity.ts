import type {
  AnnotationEntity,
  ContentEntity,
  ContentEntityReference,
  SelectorEntity,
} from "@app/common/features/page-interactions/types";
import { resolveContentEntityByAnyId } from "@/features/core/utils/content-entity-cache";

/** The global content cache that the root lookup reads. */
type NotesRootCache = {
  contentEntities: Record<string, ContentEntity>;
  referencesByContentEntityId: Record<
    string,
    { contentEntityIds: ContentEntityReference[] }
  >;
};

/** The content that a note references through its highlight or parent notes. */
export function getRootContentEntityIdForNotesOpen(
  cache: NotesRootCache,
  contentEntityId: string,
): string {
  const contentEntity = resolveCachedContentEntity(cache, contentEntityId);
  if (contentEntity?.type !== "annotation") {
    return contentEntityId;
  }

  return (
    getAnnotationRootReferenceId(cache, contentEntity, new Set()) ??
    contentEntityId
  );
}

function resolveCachedContentEntity(
  cache: NotesRootCache,
  contentEntityId: string,
): ContentEntity | null {
  return (
    resolveContentEntityByAnyId(
      {
        contentEntities: cache.contentEntities,
      },
      contentEntityId,
    ) ?? null
  );
}

function getReferenceCacheKeysForEntity(
  cache: NotesRootCache,
  contentEntityId: string,
) {
  const keys = new Set<string>();
  const addKey = (key?: string) => {
    if (key?.trim()) {
      keys.add(key);
    }
  };

  addKey(contentEntityId);

  const contentEntities = cache.contentEntities;
  const entity = resolveContentEntityByAnyId(
    { contentEntities },
    contentEntityId,
  );

  addKey(entity?.id);

  return [...keys];
}

function getCachedReferencesForEntity(
  cache: NotesRootCache,
  contentEntityId: string,
):
  | {
      contentEntityIds: ContentEntityReference[];
    }
  | undefined {
  const referencesByContentEntityId = cache.referencesByContentEntityId;

  for (const key of getReferenceCacheKeysForEntity(cache, contentEntityId)) {
    const references = referencesByContentEntityId[key];
    if (references) {
      return references;
    }
  }

  return undefined;
}

function getAnnotationRootReferenceId(
  cache: NotesRootCache,
  annotation: AnnotationEntity,
  visitedAnnotationIds: Set<string>,
): string | undefined {
  if (visitedAnnotationIds.has(annotation.id)) {
    return undefined;
  }
  visitedAnnotationIds.add(annotation.id);

  const cachedReferenceIds =
    getCachedReferencesForEntity(cache, annotation.id)
      ?.contentEntityIds.filter((reference) => reference.type !== "reply")
      .map((reference) => reference.id) ?? [];
  const referenceIds = [
    ...new Set([
      ...cachedReferenceIds,
      ...(annotation.reference_content_ids ?? []),
    ]),
  ];

  for (const referenceId of referenceIds) {
    const rootReferenceId = resolveRootReferenceCandidate(
      cache,
      referenceId,
      visitedAnnotationIds,
    );
    if (rootReferenceId != null) {
      return rootReferenceId;
    }
  }

  return undefined;
}

function resolveRootReferenceCandidate(
  cache: NotesRootCache,
  referenceId: string,
  visitedAnnotationIds: Set<string>,
): string | undefined {
  const referencedEntity = resolveCachedContentEntity(cache, referenceId);
  if (!referencedEntity) {
    return undefined;
  }

  if (referencedEntity.type === "annotation") {
    return getAnnotationRootReferenceId(
      cache,
      referencedEntity as AnnotationEntity,
      visitedAnnotationIds,
    );
  }

  if (referencedEntity.type === "selector") {
    return (referencedEntity as SelectorEntity).target_id;
  }

  return referencedEntity.id;
}
