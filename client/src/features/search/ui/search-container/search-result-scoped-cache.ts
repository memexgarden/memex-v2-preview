import type { ResultCardDataProps } from "../result-cards";
import { SearchResultEntity } from "./logic";
import type {
  SearchResultCacheRelevance,
  SearchResultCacheResourcesInputs,
  SearchResultCacheSnapshot,
} from "./search-result-cache-resources-logic";
import type {
  SearchResultsListItem,
  SelectedSearchResultEntity,
} from "./search-result-types";
import { isSearchResultsPromoItem } from "./search-results-promos";
import { extractMemexReferenceIdsFromJSONContent } from "@app/common/features/core/utils/content/reference-content-ids";
import {
  getContentEntityReferenceIds,
  toContentEntityReferences,
  type ContentEntity,
  type ContentEntityReference,
  type SelectorEntity,
} from "@app/common/features/page-interactions/types";

const isCollectionReferenceId = (referenceId: string): boolean =>
  referenceId.startsWith("view:") ||
  referenceId.startsWith("feed:") ||
  referenceId.startsWith("tag:");
type SearchResultContentEntityReferences = NonNullable<
  NonNullable<ResultCardDataProps["referencesByContentEntityId"]>[string]
>["contentEntityIds"];
export type SearchResultScopedCache = {
  contentEntitiesById: Record<string, ContentEntity>;
  referencesByContentEntityId: NonNullable<
    ResultCardDataProps["referencesByContentEntityId"]
  >;
};
type SearchResultScopedCacheSnapshot = {
  signature: string;
  /** A referenced entity of the card is not in the cache yet. */
  hasUnresolvedReferences: boolean;
  cache: SearchResultScopedCache;
};
type SearchResultRuntimeEntity = SearchResultEntity & {
  content?: unknown;
  messages?: Array<{
    content?: unknown;
  }>;
  quote_post?: unknown;
  quote_tweet?: unknown;
  target_id?: unknown;
  reference_content_ids?: ContentEntityReference[] | string[];
};
const getLegacyReferenceContentIds = (
  entity: SearchResultRuntimeEntity,
): ContentEntityReference[] | string[] | undefined =>
  "reference_content_ids" in entity ? entity.reference_content_ids : undefined;
export const EMPTY_RESULT_CARD_CACHE_REFERENCES: NonNullable<
  ResultCardDataProps["referencesByContentEntityId"]
> = {};
const getSearchResultRuntimeProps = (
  entity: SearchResultEntity,
): Partial<SelectedSearchResultEntity> => {
  const selectedEntity = entity as SelectedSearchResultEntity;
  return {
    renderKey: entity.renderKey,
    hasStreamedBrowseDetails: entity.hasStreamedBrowseDetails,
    searchChunkContext: entity.searchChunkContext,
    searchChunkMatches: entity.searchChunkMatches,
    isFake: entity.isFake,
    fakeType: entity.fakeType,
    pendingSearchEntryLoadState: entity.pendingSearchEntryLoadState,
    pendingSearchEntryErrorMessage: entity.pendingSearchEntryErrorMessage,
    pendingSearchEntryDisplay: entity.pendingSearchEntryDisplay,
    pendingSearchEntryShowAuthorImageLoading:
      entity.pendingSearchEntryShowAuthorImageLoading,
    pendingSearchEntryFailedUrlInboxEntryId:
      entity.pendingSearchEntryFailedUrlInboxEntryId,
    pendingSearchEntryDeletionInProgress:
      entity.pendingSearchEntryDeletionInProgress,
    pendingImageUpload: entity.pendingImageUpload,
    pendingPdfImport: entity.pendingPdfImport,
    kindleImportSaveState: entity.kindleImportSaveState,
    kindleImportSaveError: entity.kindleImportSaveError,
    selectedResultContentId: selectedEntity.selectedResultContentId,
  };
};
const resolveSearchResultTagIds = (
  hydratedTagIds: SearchResultEntity["tag_ids"] | undefined,
  resultTagIds: SearchResultEntity["tag_ids"] | undefined,
): SearchResultEntity["tag_ids"] =>
  hydratedTagIds != null
    ? hydratedTagIds
    : resultTagIds != null && resultTagIds.length > 0
      ? resultTagIds
      : (resultTagIds ?? []);
/** The cached entity of a result, or of the content that a selected result shows. */
export const getHydratedSearchResultEntity = (
  entity: SearchResultEntity,
  contentEntitiesById: Record<string, ContentEntity>,
): ContentEntity | undefined => {
  const selectionContentId = (entity as SelectedSearchResultEntity)
    .selectedResultContentId;
  return (
    contentEntitiesById[entity.id] ??
    (selectionContentId ? contentEntitiesById[selectionContentId] : undefined)
  );
};
export const getEffectiveSearchResultEntity = ({
  entity,
  hydratedEntity,
}: {
  entity: SearchResultEntity;
  hydratedEntity?: ContentEntity;
}): SearchResultEntity => {
  if (hydratedEntity == null) {
    return entity;
  }
  if (entity.type !== "annotation" || hydratedEntity.type !== "annotation") {
    return {
      ...entity,
      ...hydratedEntity,
      ...getSearchResultRuntimeProps(entity),
      tag_ids: resolveSearchResultTagIds(
        hydratedEntity.tag_ids,
        entity.tag_ids,
      ),
    } as SearchResultEntity;
  }
  return {
    ...entity,
    ...hydratedEntity,
    ...getSearchResultRuntimeProps(entity),
    tag_ids: resolveSearchResultTagIds(hydratedEntity.tag_ids, entity.tag_ids),
  } as SearchResultEntity;
};
/** The tag ids of the effective entity of a result. */
export const getEffectiveSearchResultTagIds = (
  entity: SearchResultEntity,
  contentEntitiesById: Record<string, ContentEntity>,
): NonNullable<SearchResultEntity["tag_ids"]> =>
  resolveSearchResultTagIds(
    getHydratedSearchResultEntity(entity, contentEntitiesById)?.tag_ids,
    entity.tag_ids,
  ) ?? [];
const getSelectorTargetEntity = (
  selector: SelectorEntity,
): ContentEntity | undefined => {
  const targetEntity = selector.target_entity;
  return targetEntity != null ? (targetEntity as ContentEntity) : undefined;
};
const getScopedReferenceRow = ({
  contentEntityId,
  searchResultReferencesByContentEntityId,
  referencesByContentEntityId,
}: {
  contentEntityId: string;
  searchResultReferencesByContentEntityId: NonNullable<
    ResultCardDataProps["referencesByContentEntityId"]
  >;
  referencesByContentEntityId: NonNullable<
    ResultCardDataProps["referencesByContentEntityId"]
  >;
}) =>
  searchResultReferencesByContentEntityId[contentEntityId] ??
  referencesByContentEntityId[contentEntityId];
const addScopedReferenceId = (ids: Set<string>, id: unknown) => {
  if (typeof id !== "string" || id.trim().length === 0) {
    return;
  }
  const normalizedId = id.trim();
  if (isCollectionReferenceId(normalizedId)) {
    return;
  }
  ids.add(normalizedId);
};
const addScopedJsonReferenceIds = (ids: Set<string>, content: unknown) => {
  for (const referenceId of extractMemexReferenceIdsFromJSONContent(content)) {
    addScopedReferenceId(ids, referenceId);
  }
};
const addScopedEntityReferenceIds = (
  ids: Set<string>,
  entity: SearchResultRuntimeEntity,
) => {
  for (const referenceId of getContentEntityReferenceIds(
    getLegacyReferenceContentIds(entity),
  )) {
    addScopedReferenceId(ids, referenceId);
  }
  if (entity.type === "annotation") {
    addScopedJsonReferenceIds(ids, entity.content);
  }
  if (entity.type === "chatThread") {
    for (const message of entity.messages ?? []) {
      addScopedJsonReferenceIds(ids, message.content);
    }
  }
  if (entity.type === "selector") {
    addScopedReferenceId(ids, entity.target_id);
  }
  if (entity.type === "twitter") {
    addScopedReferenceId(ids, entity.quote_tweet);
  }
  if (entity.type === "linkedin") {
    addScopedReferenceId(ids, entity.quote_post);
  }
};
const addScopedReferenceIds = (target: Set<string>, source: Set<string>) => {
  for (const referenceId of source) {
    addScopedReferenceId(target, referenceId);
  }
};
const getReferenceContentIdsForSignature = (
  references?: SearchResultContentEntityReferences | null,
): string =>
  (references ?? [])
    .map((reference) =>
      typeof reference === "string"
        ? reference
        : `${reference.type ?? ""}:${reference.id}`,
    )
    .slice()
    .sort()
    .join(",");
const getScopedReferenceRowSignature = (
  references?: NonNullable<
    ResultCardDataProps["referencesByContentEntityId"]
  >[string],
): string => {
  if (references == null) {
    return "";
  }
  return [
    getReferenceContentIdsForSignature(references.contentEntityIds),
    (references.tagIds ?? [])
      .map((tagId) => String(tagId))
      .slice()
      .sort()
      .join(","),
  ].join(";");
};
const getScopedContentEntitySignature = (
  entity: ContentEntity | undefined,
): string => {
  if (entity == null) {
    return "";
  }
  const tagIdsSignature = (entity.tag_ids ?? []).join(",");
  const referenceIds = new Set<string>();
  addScopedEntityReferenceIds(
    referenceIds,
    entity as SearchResultRuntimeEntity,
  );
  const referenceIdsSignature = [...referenceIds].sort().join(",");
  return [
    entity.id,
    entity.type,
    (
      entity as {
        updated_at?: unknown;
      }
    ).updated_at ?? "",
    tagIdsSignature,
    referenceIdsSignature,
  ].join(":");
};
export const buildScopedSearchResultCardCache = ({
  entity,
  hydratedEntity,
  selectionContentId,
  contentEntitiesById,
  searchResultReferencesByContentEntityId,
  referencesByContentEntityId = EMPTY_RESULT_CARD_CACHE_REFERENCES,
  currentContentEntityId,
  suppressedAnnotationReferenceEntityIds,
}: {
  entity: SearchResultEntity;
  hydratedEntity?: ContentEntity;
  selectionContentId?: string;
  contentEntitiesById: Record<string, ContentEntity>;
  searchResultReferencesByContentEntityId: NonNullable<
    ResultCardDataProps["referencesByContentEntityId"]
  >;
  referencesByContentEntityId?: NonNullable<
    ResultCardDataProps["referencesByContentEntityId"]
  >;
  currentContentEntityId?: string;
  suppressedAnnotationReferenceEntityIds?: string[];
}): SearchResultScopedCacheSnapshot => {
  const scopedContentEntitiesById: Record<string, ContentEntity> = {
    [entity.id]: hydratedEntity ?? entity,
  };
  const scopedReferencesByContentEntityId: SearchResultScopedCache["referencesByContentEntityId"] =
    {};
  const referenceIdsToResolve = new Set<string>();
  const entityReferenceIds = new Set<string>();
  const directReferenceRowIds = new Set<string>([entity.id]);
  if (selectionContentId != null) {
    directReferenceRowIds.add(selectionContentId);
    const selectedEntity = contentEntitiesById[selectionContentId];
    if (selectedEntity != null) {
      scopedContentEntitiesById[selectionContentId] = selectedEntity;
    }
  }
  if (hydratedEntity != null) {
    scopedContentEntitiesById[hydratedEntity.id] = hydratedEntity;
    addScopedEntityReferenceIds(
      entityReferenceIds,
      hydratedEntity as SearchResultRuntimeEntity,
    );
  }
  addScopedEntityReferenceIds(entityReferenceIds, entity);
  addScopedReferenceIds(referenceIdsToResolve, entityReferenceIds);
  if (entity.type === "annotation") {
    addScopedReferenceId(referenceIdsToResolve, entity.groupedParentResultId);
    addScopedReferenceId(referenceIdsToResolve, currentContentEntityId);
    for (const referenceId of suppressedAnnotationReferenceEntityIds ?? []) {
      addScopedReferenceId(referenceIdsToResolve, referenceId);
    }
  }
  for (const contentEntityId of directReferenceRowIds) {
    const referenceRow = getScopedReferenceRow({
      contentEntityId,
      searchResultReferencesByContentEntityId,
      referencesByContentEntityId,
    });
    if (referenceRow == null) {
      if (contentEntityId === entity.id && entityReferenceIds.size > 0) {
        scopedReferencesByContentEntityId[contentEntityId] = {
          contentEntityIds: toContentEntityReferences(
            [...entityReferenceIds].sort(),
          ),
          tagIds: [],
        };
      }
      continue;
    }
    scopedReferencesByContentEntityId[contentEntityId] = referenceRow;
    for (const referenceId of getContentEntityReferenceIds(
      referenceRow.contentEntityIds,
    )) {
      addScopedReferenceId(referenceIdsToResolve, referenceId);
    }
  }
  const pendingReferenceIds = [...referenceIdsToResolve];
  let hasUnresolvedReferences = false;
  for (let index = 0; index < pendingReferenceIds.length; index += 1) {
    const referenceId = pendingReferenceIds[index];
    if (referenceId == null) {
      continue;
    }
    const contentEntity = contentEntitiesById[referenceId];
    if (contentEntity == null) {
      hasUnresolvedReferences = true;
      continue;
    }
    scopedContentEntitiesById[referenceId] = contentEntity;
    if (contentEntity.type !== "selector") {
      continue;
    }
    addScopedReferenceId(referenceIdsToResolve, contentEntity.target_id);
    const selectorTarget = getSelectorTargetEntity(contentEntity);
    if (selectorTarget != null) {
      scopedContentEntitiesById[selectorTarget.id] = selectorTarget;
    }
    const selectorTargetId =
      typeof contentEntity.target_id === "string"
        ? contentEntity.target_id
        : undefined;
    if (
      selectorTargetId != null &&
      !pendingReferenceIds.includes(selectorTargetId)
    ) {
      pendingReferenceIds.push(selectorTargetId);
    }
  }
  // oxlint-disable-next-line architecture/cache-map-reads -- scopedContentEntitiesById is a local plain object built for this single entity, not the global content cache
  const contentEntitySignature = Object.keys(scopedContentEntitiesById)
    .slice()
    .sort()
    .map((contentEntityId) =>
      getScopedContentEntitySignature(
        scopedContentEntitiesById[contentEntityId],
      ),
    )
    .join("|");
  const referenceSignature = Object.keys(scopedReferencesByContentEntityId)
    .slice()
    .sort()
    .map(
      (contentEntityId) =>
        `${contentEntityId}:${getScopedReferenceRowSignature(scopedReferencesByContentEntityId[contentEntityId])}`,
    )
    .join("|");
  return {
    signature: [entity.id, contentEntitySignature, referenceSignature].join(
      "||",
    ),
    hasUnresolvedReferences,
    cache: {
      contentEntitiesById: scopedContentEntitiesById,
      referencesByContentEntityId: scopedReferencesByContentEntityId,
    },
  };
};
/**
 * The hydrated entity and scoped cache signature used to decide if a result
 * card needs an update.
 */
export const getSearchResultCacheRelevance = (
  item: object,
  snapshot: SearchResultCacheSnapshot,
  inputs: SearchResultCacheResourcesInputs,
): SearchResultCacheRelevance | null => {
  if (isSearchResultsPromoItem(item as SearchResultsListItem)) {
    return null;
  }
  const entity = item as SearchResultEntity;
  const contentEntitiesById = snapshot.contentEntitiesById as Record<
    string,
    ContentEntity
  >;
  const selectionContentId = (entity as SelectedSearchResultEntity)
    .selectedResultContentId;
  const hydratedEntity =
    contentEntitiesById[entity.id] ??
    (selectionContentId ? contentEntitiesById[selectionContentId] : undefined);
  if (entity.hasStreamedBrowseDetails) {
    return { hydratedEntity, signature: "" };
  }
  return {
    hydratedEntity,
    signature: buildScopedSearchResultCardCache({
      entity: getEffectiveSearchResultEntity({
        entity,
        hydratedEntity: hydratedEntity,
      }),
      hydratedEntity: hydratedEntity,
      selectionContentId,
      contentEntitiesById,
      searchResultReferencesByContentEntityId:
        inputs.searchResultReferencesByContentEntityId as SearchResultScopedCache["referencesByContentEntityId"],
      referencesByContentEntityId:
        snapshot.referencesByContentEntityId ??
        EMPTY_RESULT_CARD_CACHE_REFERENCES,
      currentContentEntityId: inputs.currentContentEntityId,
      suppressedAnnotationReferenceEntityIds:
        inputs.suppressedAnnotationReferenceEntityIds,
    }).signature,
  };
};
