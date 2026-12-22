import type { JSONContent } from "@tiptap/core";
import {
  extractMemexReferenceIdsFromJSONContent,
  getAnnotationReferenceContentIds,
} from "@app/common/features/annotations/util/reference-content-ids";
import type {
  AnnotationEntity,
  ContentEntity,
  ContentEntityReference,
  SelectorEntity,
} from "@app/common/features/page-interactions/types";
import {
  getContentEntityReferenceIds,
  mergeContentEntityReferences,
} from "@app/common/features/page-interactions/types";
import type { CachedContentEntity, ExtGlobalUIState } from "../types";
import { areCacheValuesEqual } from "../ui/cache-equality";
import {
  buildLoadedContentEntityCacheEntries,
  getContentEntityIdentityIds,
} from "../ui/content-entity-cache";

/** The cache fields that the reference readers look at. */
export type ReferenceCacheState = Pick<
  ExtGlobalUIState,
  "contentEntities" | "referencesByContentEntityId"
>;

function hasRenderableAnnotationContent(
  entity: CachedContentEntity | undefined,
): entity is CachedContentEntity & AnnotationEntity {
  if (entity?.type !== "annotation") {
    return false;
  }

  const content = (entity as AnnotationEntity).content;
  return (
    content != null &&
    typeof content === "object" &&
    Array.isArray(content.content) &&
    content.content.length > 0
  );
}

export function getReferenceCacheKeysForEntity(
  state: ReferenceCacheState,
  id: string,
  contentEntities = state.contentEntities,
): string[] {
  if (id.trim().length === 0) {
    return [];
  }

  const keys = new Set<string>([id]);
  const entity =
    contentEntities[id] ??
    Object.values(contentEntities).find((candidate) =>
      getContentEntityIdentityIds(candidate).has(id),
    );
  const entityIdentityIds = getContentEntityIdentityIds(entity, id);

  for (const identityId of entityIdentityIds) {
    keys.add(identityId);
  }

  for (const [cacheKey, cachedEntity] of Object.entries(contentEntities)) {
    const cachedIdentityIds = getContentEntityIdentityIds(
      cachedEntity,
      cacheKey,
    );
    const matchesEntity = entity != null && cachedEntity.id === entity.id;
    const matchesIdentity = [...entityIdentityIds].some((identityId) =>
      cachedIdentityIds.has(identityId),
    );

    if (matchesEntity || matchesIdentity) {
      keys.add(cacheKey);
      for (const identityId of cachedIdentityIds) {
        keys.add(identityId);
      }
    }
  }

  return [...keys];
}

export function getCachedReferencesForEntity(
  state: ReferenceCacheState,
  id: string,
): ExtGlobalUIState["referencesByContentEntityId"][string] | undefined {
  for (const key of getReferenceCacheKeysForEntity(state, id)) {
    const entry = state.referencesByContentEntityId[key];
    if (entry) {
      return entry;
    }
  }

  return undefined;
}

export function resolveCachedContentEntityByAnyId(
  state: ReferenceCacheState,
  id: string,
): CachedContentEntity | undefined {
  const directEntity = state.contentEntities[id];
  if (directEntity) {
    return directEntity;
  }

  return Object.values(state.contentEntities).find((entity) =>
    getContentEntityIdentityIds(entity).has(id),
  );
}

export function annotationReferencesSelectorTargetingContent(
  state: ReferenceCacheState,
  params: {
    note: JSONContent;
    targetContentId: ContentEntity["id"];
  },
): boolean {
  const targetEntity = resolveCachedContentEntityByAnyId(
    state,
    params.targetContentId,
  );
  const targetIdentityIds = getContentEntityIdentityIds(
    targetEntity,
    params.targetContentId,
  );

  for (const referenceId of extractMemexReferenceIdsFromJSONContent(
    params.note,
  )) {
    const referencedEntity = resolveCachedContentEntityByAnyId(
      state,
      referenceId,
    );
    if (referencedEntity?.type !== "selector") {
      continue;
    }

    const selector = referencedEntity as SelectorEntity & {
      target_entity?: ContentEntity;
    };
    const selectorTargetEntity =
      selector.target_entity ??
      resolveCachedContentEntityByAnyId(state, selector.target_id);
    const selectorTargetIdentityIds = getContentEntityIdentityIds(
      selectorTargetEntity,
      selector.target_id,
    );

    for (const selectorTargetId of selectorTargetIdentityIds) {
      if (targetIdentityIds.has(selectorTargetId)) {
        return true;
      }
    }
  }

  return false;
}

export function buildContentEntityCacheEntries(
  entities: ContentEntity[],
): Array<[string, CachedContentEntity]> {
  return buildLoadedContentEntityCacheEntries(entities).map(
    ([cacheKey, entity]) => [cacheKey, entity as CachedContentEntity],
  );
}

export function getPreferredCachedReferenceId(
  state: ReferenceCacheState,
  id: string,
  entities: ContentEntity[] = [],
): string {
  const matchedEntity =
    entities.find((entity) => entity.id === id) ??
    entities.find((entity) => getContentEntityIdentityIds(entity).has(id)) ??
    resolveCachedContentEntityByAnyId(state, id);

  return matchedEntity?.id ?? id;
}

export function normalizeReferenceIdsForCache(
  state: ReferenceCacheState,
  ids: string[],
  entities: ContentEntity[] = [],
): string[] {
  return [
    ...new Set(
      ids.map((id) => getPreferredCachedReferenceId(state, id, entities)),
    ),
  ];
}

export function normalizeContentEntityReferencesForCache(
  state: ReferenceCacheState,
  references: ContentEntityReference[],
  entities: ContentEntity[] = [],
): ContentEntityReference[] {
  return references.map((reference) => {
    const id = getPreferredCachedReferenceId(state, reference.id, entities);
    const matchedEntity =
      entities.find((entity) => entity.id === id) ?? state.contentEntities[id];
    const sharedResourceIds = reference.sharedResourceIds?.length
      ? [...new Set(reference.sharedResourceIds)]
      : undefined;

    return {
      id,
      ...(reference.type ? { type: reference.type } : {}),
      ...(reference.visibility ? { visibility: reference.visibility } : {}),
      ...((reference.entityType ?? matchedEntity?.type)
        ? {
            entityType: reference.entityType ?? matchedEntity?.type,
          }
        : {}),
      ...(sharedResourceIds ? { sharedResourceIds } : {}),
    };
  });
}

export function mergeFetchedContentEntityForCache(params: {
  existing?: CachedContentEntity;
  fetched: CachedContentEntity;
}): CachedContentEntity {
  const merged = mergeFetchedContentEntityFields(params);
  return params.existing != null && areCacheValuesEqual(params.existing, merged)
    ? params.existing
    : merged;
}

export function mergeFetchedContentEntityFields(params: {
  existing?: CachedContentEntity;
  fetched: CachedContentEntity;
}): CachedContentEntity {
  if (
    hasRenderableAnnotationContent(params.existing) &&
    params.fetched.type === "annotation" &&
    !hasRenderableAnnotationContent(params.fetched)
  ) {
    const fetchedAnnotation = params.fetched as AnnotationEntity;
    return {
      ...fetchedAnnotation,
      content: params.existing.content,
      text: fetchedAnnotation.text ?? params.existing.text,
    } as CachedContentEntity;
  }

  const fetchedCarriesUnsavedState = Object.prototype.hasOwnProperty.call(
    params.fetched,
    "unsaved",
  );
  if (
    params.existing?.unsaved === true &&
    fetchedCarriesUnsavedState &&
    params.fetched.unsaved !== false
  ) {
    return {
      ...params.fetched,
      unsaved: true,
    } as CachedContentEntity;
  }

  return params.fetched;
}

export function mergeFetchedReferenceObjectsWithOptimisticLocalState(
  state: ReferenceCacheState,
  contentEntityId: string,
  fetchedReferences: ContentEntityReference[],
  preserveExistingReferenceIds?: ReadonlySet<string>,
): ContentEntityReference[] {
  const fetchedIdSet = new Set(
    fetchedReferences.map((reference) => reference.id),
  );
  const existingReferences =
    getCachedReferencesForEntity(state, contentEntityId)?.contentEntityIds ??
    [];

  const optimisticExistingReferences = existingReferences.filter(
    (reference) => {
      const entity = state.contentEntities[reference.id];
      return (
        !fetchedIdSet.has(reference.id) &&
        (entity?.unsaved === true ||
          preserveExistingReferenceIds?.has(reference.id) === true)
      );
    },
  );

  return mergeContentEntityReferences(
    optimisticExistingReferences,
    fetchedReferences,
  );
}

export function mergeFetchedReferencesWithOptimisticLocalState(
  state: ReferenceCacheState,
  contentEntityId: string,
  fetchedContentEntityIds: string[],
): ContentEntityReference[] {
  const fetchedIdSet = new Set(fetchedContentEntityIds);
  const existingReferences =
    getCachedReferencesForEntity(state, contentEntityId)?.contentEntityIds ??
    [];
  const existingReferenceById = new Map(
    existingReferences.map((reference) => [reference.id, reference]),
  );

  const optimisticExistingReferences = existingReferences.filter(
    (reference) => {
      const entity = state.contentEntities[reference.id];
      return entity?.unsaved === true && !fetchedIdSet.has(reference.id);
    },
  );
  const fetchedReferences = fetchedContentEntityIds.map((id) => {
    const existingReference = existingReferenceById.get(id);
    return {
      id,
      ...(existingReference?.type ? { type: existingReference.type } : {}),
      ...(existingReference?.visibility
        ? { visibility: existingReference.visibility }
        : {}),
    };
  });

  return mergeContentEntityReferences(
    optimisticExistingReferences,
    fetchedReferences,
  );
}

export function getAnnotationReferenceIds(
  state: ReferenceCacheState,
  annotation: Pick<AnnotationEntity, "id" | "content">,
): ContentEntity["id"][] {
  const directReferenceIds = getContentEntityReferenceIds(
    getCachedReferencesForEntity(state, annotation.id)?.contentEntityIds,
  );

  return getAnnotationReferenceContentIds({
    annotationContent: annotation.content,
    relatedContentIds: directReferenceIds,
  });
}

export function isSelectorReferencedByAnotherCachedEntity(
  state: ReferenceCacheState,
  params: {
    selectorId: ContentEntity["id"];
    deletedAnnotationId: AnnotationEntity["id"];
    contentEntities: ExtGlobalUIState["contentEntities"];
    referencesByContentEntityId: ExtGlobalUIState["referencesByContentEntityId"];
  },
): boolean {
  const { selectorId, deletedAnnotationId, contentEntities } = params;

  for (const entity of Object.values(contentEntities)) {
    if (
      entity?.type === "annotation" &&
      entity.id !== deletedAnnotationId &&
      getAnnotationReferenceIds(state, entity).includes(selectorId)
    ) {
      return true;
    }
  }

  return Object.entries(params.referencesByContentEntityId).some(
    ([ownerId, refs]) => {
      if (
        ownerId === deletedAnnotationId ||
        !getContentEntityReferenceIds(refs.contentEntityIds).includes(
          selectorId,
        )
      ) {
        return false;
      }

      const owner = contentEntities[ownerId];
      return owner == null || owner.type === "chatThread";
    },
  );
}

export function getPublicNoteReferenceCacheKeys(
  state: ReferenceCacheState,
  params: {
    sourceContentId: ContentEntity["id"];
    primaryReferenceCacheKey: ContentEntity["id"];
  },
): ContentEntity["id"][] {
  const keys = new Set<ContentEntity["id"]>([
    params.primaryReferenceCacheKey,
    params.sourceContentId,
  ]);
  const sharedCacheKeySuffix = `:${params.sourceContentId}`;

  for (const cacheKey of Object.keys(state.referencesByContentEntityId)) {
    if (
      cacheKey.startsWith("shared:") &&
      cacheKey.endsWith(sharedCacheKeySuffix)
    ) {
      keys.add(cacheKey);
    }
  }

  return [...keys];
}
