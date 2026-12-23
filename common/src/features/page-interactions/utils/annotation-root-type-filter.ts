import type {
  AnnotationEntity,
  ContentEntity,
  SelectorEntity,
  ContentReferences,
} from "@app/common/features/page-interactions/types";
import { getContentEntityReferenceIds } from "@app/common/features/page-interactions/types";
import { extractMemexReferenceIdsFromJSONContent } from "@app/common/features/core/utils/content/reference-content-ids";
import { getRequiredSearchResultContentId } from "@app/common/features/core/utils/search/search-result-projection";
import { isNonEmptyString } from "@app/common/features/core/utils/is-non-empty-string";

const collectAnnotationReferenceIds = (
  annotation: AnnotationEntity,
): string[] => {
  const referencedIds = new Set<string>();

  for (const id of extractMemexReferenceIdsFromJSONContent(
    annotation.content,
  )) {
    if (isNonEmptyString(id)) {
      referencedIds.add(id);
    }
  }

  return [...referencedIds];
};

export const isAnnotationContentTypeFilterWithSelectedRoots = (
  contentTypes: string[] | undefined,
): contentTypes is string[] => {
  if (!contentTypes?.includes("annotation")) {
    return false;
  }

  return contentTypes.some((contentType) => contentType !== "annotation");
};

const matchesSelectedRootContentTypes = (params: {
  entity: ContentEntity;
  selectedRootContentTypes: Set<string>;
  extraEntitiesById: Map<string, ContentEntity>;
  visitedEntityIds?: Set<string>;
}): boolean => {
  const {
    entity,
    selectedRootContentTypes,
    extraEntitiesById,
    visitedEntityIds = new Set<string>(),
  } = params;

  if (visitedEntityIds.has(entity.id)) {
    return false;
  }
  visitedEntityIds.add(entity.id);

  if (selectedRootContentTypes.has(entity.type)) {
    return true;
  }

  if (entity.type !== "selector") {
    return false;
  }

  const selector = entity as SelectorEntity;
  if (selector.target_entity) {
    return matchesSelectedRootContentTypes({
      entity: selector.target_entity,
      selectedRootContentTypes,
      extraEntitiesById,
      visitedEntityIds,
    });
  }

  if (!isNonEmptyString(selector.target_id)) {
    return false;
  }

  const targetEntity = extraEntitiesById.get(selector.target_id);
  if (!targetEntity) {
    return false;
  }

  return matchesSelectedRootContentTypes({
    entity: targetEntity,
    selectedRootContentTypes,
    extraEntitiesById,
    visitedEntityIds,
  });
};

export const filterSearchResultsForSelectedAnnotationRootTypes = (params: {
  results: ContentEntity[];
  selectedRootContentTypes: Set<string>;
  extraEntities: ContentEntity[];
  referencesByContentEntityId: NonNullable<
    ContentReferences["referencesByContentEntityId"]
  >;
}): ContentEntity[] => {
  const entitiesById = new Map(
    [...params.results, ...params.extraEntities].map((entity) => [
      entity.id,
      entity,
    ]),
  );

  return params.results.filter((entity) => {
    if (entity.type !== "annotation") {
      return params.selectedRootContentTypes.has(entity.type);
    }

    const annotationReferenceIds = new Set([
      ...collectAnnotationReferenceIds(entity as AnnotationEntity),
      ...getContentEntityReferenceIds(
        params.referencesByContentEntityId[
          getRequiredSearchResultContentId(entity)
        ]?.contentEntityIds,
      ),
    ]);

    if (annotationReferenceIds.size === 0) {
      return false;
    }

    for (const referenceId of annotationReferenceIds) {
      const referencedEntity = entitiesById.get(referenceId);
      if (!referencedEntity) {
        continue;
      }

      if (
        matchesSelectedRootContentTypes({
          entity: referencedEntity,
          selectedRootContentTypes: params.selectedRootContentTypes,
          extraEntitiesById: entitiesById,
        })
      ) {
        return true;
      }
    }

    return false;
  });
};
