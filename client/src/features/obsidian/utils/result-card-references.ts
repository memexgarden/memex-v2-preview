import {
  type AnnotationEntity,
  type ContentEntityReference,
  type ContentEntity,
  type SelectorEntity,
  getContentEntityReferenceIds,
} from "@app/common/features/page-interactions/types";
import {
  findAnnotationTargetReferenceId,
  getAnnotationReferenceContentIds,
} from "@app/common/features/core/utils/content/reference-content-ids";

export interface MemexResultCardReferences {
  contentEntityIds: ContentEntityReference[];
  tagIds: string[];
}

export function trimNonEmptyString(
  value: string | undefined | null,
): string | null {
  const trimmed = value?.trim();
  return trimmed?.length ? trimmed : null;
}

export function getContentEntityFromCache(params: {
  contentEntitiesById: Record<string, ContentEntity>;
  id: string;
}): ContentEntity | undefined {
  return (
    params.contentEntitiesById[params.id] ??
    Object.values(params.contentEntitiesById).find(
      (entity) =>
        ("content_id" in entity && entity.content_id === params.id) ||
        ("external_id" in entity && entity.external_id === params.id),
    )
  );
}

export function resolveResultCardReferenceRootEntity(params: {
  entity: ContentEntity;
  contentEntitiesById: Record<string, ContentEntity>;
  referencesByContentEntityId?: Record<
    string,
    MemexResultCardReferences | undefined
  >;
  visitedIds?: Set<string>;
}): ContentEntity | null {
  const visitedIds = params.visitedIds ?? new Set<string>();
  if (visitedIds.has(params.entity.id)) {
    return null;
  }
  visitedIds.add(params.entity.id);

  if (params.entity.type === "selector") {
    const selectorEntity = params.entity as SelectorEntity;
    const targetEntity =
      selectorEntity.target_entity ??
      getContentEntityFromCache({
        contentEntitiesById: params.contentEntitiesById,
        id: selectorEntity.target_id,
      });

    if (!targetEntity) {
      return null;
    }

    return (
      resolveResultCardReferenceRootEntity({
        ...params,
        entity: targetEntity,
        visitedIds,
      }) ?? targetEntity
    );
  }

  if (params.entity.type === "annotation") {
    const annotationEntity = params.entity as AnnotationEntity;
    const referenceContentIds = getAnnotationReferenceContentIds({
      annotationContent: annotationEntity.content,
      relatedContentIds: getContentEntityReferenceIds(
        params.referencesByContentEntityId?.[annotationEntity.id]
          ?.contentEntityIds,
      ),
    });
    const rootReferenceId =
      findAnnotationTargetReferenceId({
        annotationContent: annotationEntity.content,
        referenceContentIds,
      }) ?? referenceContentIds[0];

    if (!rootReferenceId) {
      return null;
    }

    const rootReferenceEntity = getContentEntityFromCache({
      contentEntitiesById: params.contentEntitiesById,
      id: rootReferenceId,
    });
    if (!rootReferenceEntity) {
      return null;
    }

    return (
      resolveResultCardReferenceRootEntity({
        ...params,
        entity: rootReferenceEntity,
        visitedIds,
      }) ?? rootReferenceEntity
    );
  }

  return params.entity;
}
