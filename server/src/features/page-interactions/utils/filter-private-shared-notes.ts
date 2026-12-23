import type { ContentReferences } from "@app/common/features/page-interactions/types";
import {
  filterContentEntityReferences,
  getContentEntityReferenceIds,
} from "@app/common/features/page-interactions/types";
import { annotationIsHiddenFromRequester } from "./get-content-references-helpers";

function getEntityLookupIds(
  entity: ContentReferences["contentEntities"][number],
): string[] {
  return entity.id.length > 0 ? [entity.id] : [];
}

export function filterPrivateSharedNotes(
  references: ContentReferences,
  requesterUserId: string | null | undefined,
): ContentReferences {
  const hiddenAnnotationIds = new Set<string>();
  const visibleAnnotationIds = new Set<string>();

  for (const entity of references.contentEntities) {
    if (entity.type !== "annotation") {
      continue;
    }

    const targetSet = annotationIsHiddenFromRequester(entity, requesterUserId)
      ? hiddenAnnotationIds
      : visibleAnnotationIds;

    for (const id of getEntityLookupIds(entity)) {
      targetSet.add(id);
    }
  }

  if (hiddenAnnotationIds.size === 0) {
    return references;
  }

  const hiddenReferencedIds = new Set<string>();
  const visibleReferencedIds = new Set<string>();
  const referencesByContentEntityId =
    references.referencesByContentEntityId ?? {};

  for (const [contentEntityId, contentReferences] of Object.entries(
    referencesByContentEntityId,
  )) {
    if (hiddenAnnotationIds.has(contentEntityId)) {
      for (const referenceId of getContentEntityReferenceIds(
        contentReferences.contentEntityIds,
      )) {
        hiddenReferencedIds.add(referenceId);
      }
      continue;
    }

    if (visibleAnnotationIds.has(contentEntityId)) {
      for (const referenceId of getContentEntityReferenceIds(
        contentReferences.contentEntityIds,
      )) {
        visibleReferencedIds.add(referenceId);
      }
    }
  }

  const hiddenOnlyReferencedIds = new Set(
    [...hiddenReferencedIds].filter(
      (referenceId) => !visibleReferencedIds.has(referenceId),
    ),
  );
  const retainedContentEntities = references.contentEntities.filter(
    (entity) => {
      const lookupIds = getEntityLookupIds(entity);
      if (lookupIds.some((id) => hiddenAnnotationIds.has(id))) {
        return false;
      }

      return !lookupIds.some((id) => hiddenOnlyReferencedIds.has(id));
    },
  );

  const nextReferencesByContentEntityId: NonNullable<
    ContentReferences["referencesByContentEntityId"]
  > = {};
  for (const [contentEntityId, contentReferences] of Object.entries(
    referencesByContentEntityId,
  )) {
    if (hiddenAnnotationIds.has(contentEntityId)) {
      continue;
    }

    nextReferencesByContentEntityId[contentEntityId] = {
      contentEntityIds: filterContentEntityReferences(
        contentReferences.contentEntityIds,
        (reference) =>
          !hiddenAnnotationIds.has(reference.id) &&
          !hiddenOnlyReferencedIds.has(reference.id),
      ),
      tagIds: contentReferences.tagIds,
    };
  }

  const retainedTagIds = new Set(
    retainedContentEntities.flatMap((entity) =>
      Array.isArray(entity.tag_ids) ? entity.tag_ids : [],
    ),
  );
  for (const referencesForEntity of Object.values(
    nextReferencesByContentEntityId,
  )) {
    for (const tagId of referencesForEntity.tagIds) {
      retainedTagIds.add(tagId);
    }
  }

  const retainedRelationshipCounts = Object.fromEntries(
    Object.entries(references.relationshipCountsByContentEntityId ?? {}).filter(
      ([contentEntityId]) => !hiddenAnnotationIds.has(contentEntityId),
    ),
  );
  const {
    contentEntities: _contentEntities,
    tagEntities: _tagEntities,
    referencesByContentEntityId: _referencesByContentEntityId,
    relationshipCountsByContentEntityId: _relationshipCountsByContentEntityId,
    rootReferenceIds: _rootReferenceIds,
    ...retainedMetadata
  } = references;

  return {
    ...retainedMetadata,
    contentEntities: retainedContentEntities,
    tagEntities: references.tagEntities.filter((tag) =>
      retainedTagIds.has(tag.id),
    ),
    rootReferenceIds: references.rootReferenceIds?.filter(
      (id) => !hiddenAnnotationIds.has(id),
    ),
    ...(Object.keys(retainedRelationshipCounts).length > 0
      ? {
          relationshipCountsByContentEntityId: retainedRelationshipCounts,
        }
      : {}),
    ...(Object.keys(nextReferencesByContentEntityId).length > 0
      ? { referencesByContentEntityId: nextReferencesByContentEntityId }
      : {}),
  };
}
