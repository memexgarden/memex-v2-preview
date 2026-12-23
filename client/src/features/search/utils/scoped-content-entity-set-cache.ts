import type {
  SearchLogicDependencies,
  SearchLogicState,
} from "../ui/search-container/search-logic-types";
import {
  type ContentEntity,
  type ContentReferences,
  type SelectorEntity,
  getContentEntityReferenceIds,
  toContentEntityReferences,
} from "@app/common/features/page-interactions/types";
import { getEffectiveContentTypesForLocalUiFiltering } from "../ui/search-container/filter-scope-expression";
import { getLegacyReferenceContentIds } from "../ui/search-container/search-annotation-result-logic";
import { DEFAULT_SEARCH_LIMIT } from "@app/common/features/search/utils/search-constants";
import { isRenderableSearchResultEntity } from "./search-result-entities";
import type { SearchResultEntity } from "../types";

function resolveCachedScopedContentEntityByAnyId(
  input: SearchLogicDependencies,
  id: string,
): ContentEntity | undefined {
  const cachedEntities = input.globalLogic.state.contentEntities;
  const direct = cachedEntities[id];
  if (direct) {
    return direct as ContentEntity;
  }

  return Object.values(cachedEntities).find((entity) => {
    const runtimeEntity = entity as ContentEntity & {
      content_id?: string;
      contentEntityId?: string;
      userLibraryId?: string;
    };

    return (
      runtimeEntity.id === id ||
      runtimeEntity.content_id === id ||
      runtimeEntity.contentEntityId === id ||
      runtimeEntity.userLibraryId === id
    );
  }) as ContentEntity | undefined;
}

export function getScopedContentEntitySetCacheSnapshot(
  input: SearchLogicDependencies,
  params: Pick<
    SearchLogicState,
    | "contentTypes"
    | "excludedContentTypes"
    | "selectedTagIds"
    | "tagFilterMode"
    | "startDate"
    | "endDate"
    | "sortBy"
  >,
): { entities: ContentEntity[]; hasAllEntities: boolean } {
  const scopedContentEntityIds = input.contentEntitySet?.ids;
  if (!scopedContentEntityIds) {
    return { entities: [], hasAllEntities: false };
  }

  const contentTypes = new Set(
    getEffectiveContentTypesForLocalUiFiltering(params),
  );
  const selectedTagIds = new Set(params.selectedTagIds);
  const seenIds = new Set<string>();
  const entities: ContentEntity[] = [];

  for (const id of scopedContentEntityIds) {
    const entity = resolveCachedScopedContentEntityByAnyId(input, id);
    if (!entity) {
      return { entities, hasAllEntities: false };
    }
    if (seenIds.has(entity.id)) {
      continue;
    }
    seenIds.add(entity.id);
    entities.push(entity);
  }

  const filteredEntities = entities.filter((entity) => {
    if (contentTypes.size > 0 && !contentTypes.has(entity.type)) {
      return false;
    }

    if (selectedTagIds.size > 0) {
      const entityTagIds = new Set(entity.tag_ids ?? []);
      const selectedTagIdList = [...selectedTagIds];
      const hasAnySelectedTag = selectedTagIdList.some((tagId) =>
        entityTagIds.has(tagId),
      );
      const hasAllSelectedTags = selectedTagIdList.every((tagId) =>
        entityTagIds.has(tagId),
      );
      const isTagMatch =
        params.tagFilterMode === "all"
          ? hasAllSelectedTags
          : params.tagFilterMode === "any"
            ? hasAnySelectedTag
            : params.tagFilterMode === "notAll"
              ? !hasAllSelectedTags
              : !hasAnySelectedTag;

      if (!isTagMatch) {
        return false;
      }
    }

    const entityTime = new Date(entity.created_at).getTime();
    if (
      Number.isFinite(entityTime) &&
      ((params.startDate != null && entityTime < params.startDate) ||
        (params.endDate != null && entityTime > params.endDate))
    ) {
      return false;
    }

    return true;
  });

  if (params.sortBy == null) {
    return { entities: filteredEntities, hasAllEntities: true };
  }

  return {
    entities: [...filteredEntities].sort((a, b) => {
      const aTime = new Date(a.created_at).getTime();
      const bTime = new Date(b.created_at).getTime();
      const normalizedATime = Number.isFinite(aTime) ? aTime : 0;
      const normalizedBTime = Number.isFinite(bTime) ? bTime : 0;
      return params.sortBy === "date-asc"
        ? normalizedATime - normalizedBTime
        : normalizedBTime - normalizedATime;
    }),
    hasAllEntities: true,
  };
}

export function getScopedContentEntityReferencesFromCache(
  input: SearchLogicDependencies,
  results: ContentEntity[],
): {
  referencesByContentEntityId: NonNullable<
    ContentReferences["referencesByContentEntityId"]
  >;
  hasAllReferences: boolean;
} {
  const cachedReferences =
    input.globalLogic.state.referencesByContentEntityId ?? {};
  const cachedEntities = input.globalLogic.state.contentEntities ?? {};
  const referencesByContentEntityId: NonNullable<
    ContentReferences["referencesByContentEntityId"]
  > = {};
  let hasAllReferences = true;

  const hasCachedSelectorTarget = (entity: ContentEntity): boolean => {
    if (entity.type !== "selector") {
      return true;
    }

    const targetId = (entity as SelectorEntity).target_id;
    if (typeof targetId !== "string" || targetId.length === 0) {
      return true;
    }

    return (
      (entity as SelectorEntity).target_entity != null ||
      resolveCachedScopedContentEntityByAnyId(input, targetId) != null
    );
  };

  const copyCachedReferenceRow = (contentEntityId: string): void => {
    if (referencesByContentEntityId[contentEntityId] != null) {
      return;
    }

    const referenceRow = cachedReferences[contentEntityId];
    if (referenceRow == null) {
      return;
    }

    const contentEntityIds = referenceRow.contentEntityIds.filter(
      (reference) => {
        const referencedEntity = resolveCachedScopedContentEntityByAnyId(
          input,
          reference.id,
        );
        if (
          referencedEntity == null ||
          !hasCachedSelectorTarget(referencedEntity)
        ) {
          hasAllReferences = false;
          return false;
        }

        return true;
      },
    );

    if (contentEntityIds.length === 0 && referenceRow.tagIds.length === 0) {
      return;
    }

    referencesByContentEntityId[contentEntityId] = {
      contentEntityIds,
      tagIds: referenceRow.tagIds,
    };

    for (const reference of contentEntityIds) {
      const referencedEntity = resolveCachedScopedContentEntityByAnyId(
        input,
        reference.id,
      );
      copyCachedReferenceRow(referencedEntity?.id ?? reference.id);
    }
  };

  for (const result of results) {
    copyCachedReferenceRow(result.id);

    if (referencesByContentEntityId[result.id] != null) {
      continue;
    }

    const referenceIds = getContentEntityReferenceIds(
      getLegacyReferenceContentIds(result),
    );
    const cachedReferenceIds = referenceIds.filter((referenceId) => {
      const referencedEntity = resolveCachedScopedContentEntityByAnyId(
        input,
        referenceId,
      );
      if (
        referencedEntity == null ||
        !hasCachedSelectorTarget(referencedEntity)
      ) {
        hasAllReferences = false;
        return false;
      }

      return true;
    });

    if (cachedReferenceIds.length === 0) {
      continue;
    }

    referencesByContentEntityId[result.id] = {
      contentEntityIds: toContentEntityReferences(cachedReferenceIds),
      tagIds: [],
    };

    for (const referenceId of cachedReferenceIds) {
      copyCachedReferenceRow(referenceId);
    }
  }

  return {
    referencesByContentEntityId,
    hasAllReferences,
  };
}

export function getInitialScopedContentEntitySetState(
  input: SearchLogicDependencies,
  params: Pick<
    SearchLogicState,
    | "query"
    | "contentTypes"
    | "excludedContentTypes"
    | "selectedTagIds"
    | "tagFilterMode"
    | "startDate"
    | "endDate"
    | "sortBy"
  >,
): Pick<
  SearchLogicState,
  | "filteredResults"
  | "snippets"
  | "visibleResultIds"
  | "loadState"
  | "canLoadMore"
  | "annotationHydrationState"
  | "searchResultReferencesByContentEntityId"
> | null {
  const scopedContentEntityIds = input.contentEntitySet?.ids;
  if (!scopedContentEntityIds || params.query.trim().length > 0) {
    return null;
  }
  if (scopedContentEntityIds.length === 0) {
    return {
      filteredResults: [],
      visibleResultIds: [],
      snippets: {},
      loadState: "success",
      canLoadMore: false,
      annotationHydrationState: "success",
      searchResultReferencesByContentEntityId: {},
    };
  }

  const snapshot = getScopedContentEntitySetCacheSnapshot(input, params);
  if (!snapshot.hasAllEntities) {
    return null;
  }

  const filteredResults = snapshot.entities
    .slice(0, DEFAULT_SEARCH_LIMIT)
    .filter(isRenderableSearchResultEntity) as SearchResultEntity[];
  const scopedReferences = getScopedContentEntityReferencesFromCache(
    input,
    filteredResults,
  );

  return {
    filteredResults,
    visibleResultIds: filteredResults.map((result) => result.id),
    snippets: {},
    loadState: "success",
    canLoadMore: snapshot.entities.length > DEFAULT_SEARCH_LIMIT,
    annotationHydrationState: scopedReferences.hasAllReferences
      ? "success"
      : "partial-error",
    searchResultReferencesByContentEntityId:
      scopedReferences.referencesByContentEntityId,
  };
}
