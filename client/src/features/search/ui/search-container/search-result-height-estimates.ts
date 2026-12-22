import { RESULT_CARD_COLLAPSED_CONTENT_HEIGHT_PX } from "../result-cards/constants";
import { SearchResultEntity } from "./logic";
import { type SearchLogicState } from "./search-logic-types";
import {
  computeLoadedGridResultCardHeight,
  estimatePrepaintTextHeightPx,
  type GridCardHeightModelContext,
} from "./prepaint-text-height";
import { getEffectiveSearchResultEntity } from "./search-result-scoped-cache";
import type {
  MeasuredGridItemHeight,
  SearchResultsListItem,
  SearchResultsVirtualItem,
  SelectedSearchResultEntity,
} from "./search-result-types";
import {
  SEARCH_RESULTS_GRID_ESTIMATED_ITEM_HEIGHT_PX,
  getSearchResultsGridLoadingSkeletonEstimatedHeightPx,
} from "./search-results-loading-specs";
import { isSearchResultsPromoItem } from "./search-results-promos";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import { isEmulator } from "@/features/core/utils/env";
import type {
  ContentEntity,
  InstagramContentEntity,
  InstagramProfileContentEntity,
} from "@app/common/features/page-interactions/types";

const SEARCH_RESULTS_LIST_ESTIMATED_ITEM_HEIGHT_PX =
  RESULT_CARD_COLLAPSED_CONTENT_HEIGHT_PX;
const INSTAGRAM_PROFILE_GRID_BASE_ESTIMATED_HEIGHT_PX = 116;
const INSTAGRAM_PROFILE_GRID_FOOTER_ESTIMATED_HEIGHT_PX = 41;
const INSTAGRAM_PROFILE_LIST_ESTIMATED_HEIGHT_PX =
  SEARCH_RESULTS_LIST_ESTIMATED_ITEM_HEIGHT_PX;
const INSTAGRAM_POST_GRID_BASE_ESTIMATED_HEIGHT_PX = 132;
const INSTAGRAM_POST_LIST_MEDIA_ESTIMATED_HEIGHT_PX = 112;
const INSTAGRAM_PROFILE_GRID_COLLAPSED_DESCRIPTION_LINES = 8;
const INSTAGRAM_POST_GRID_COLLAPSED_CAPTION_LINES = 8;
const warnedMissingSearchResultHeightEstimateContentTypes = new Set<string>();
const hasInstagramMedia = (entity: InstagramContentEntity): boolean =>
  Array.isArray(entity.media) && entity.media.length > 0;
const estimateInstagramProfileResultHeightPx = ({
  entity,
  viewMode,
  cardWidthPx,
}: {
  entity: InstagramProfileContentEntity;
  viewMode: SearchLogicState["viewMode"];
  cardWidthPx: number;
}): number => {
  if (viewMode === "list") {
    return INSTAGRAM_PROFILE_LIST_ESTIMATED_HEIGHT_PX;
  }
  const descriptionHeightPx = estimatePrepaintTextHeightPx({
    text: entity.description,
    widthPx: cardWidthPx,
    preserveLineBreaks: true,
    collapsedLineCount: INSTAGRAM_PROFILE_GRID_COLLAPSED_DESCRIPTION_LINES,
  });
  const hasFooter =
    entity.is_verified === true ||
    (Array.isArray(entity.bio_links) && entity.bio_links.length > 0);
  return (
    INSTAGRAM_PROFILE_GRID_BASE_ESTIMATED_HEIGHT_PX +
    descriptionHeightPx +
    (hasFooter ? INSTAGRAM_PROFILE_GRID_FOOTER_ESTIMATED_HEIGHT_PX : 0)
  );
};
const estimateInstagramPostResultHeightPx = ({
  entity,
  viewMode,
  cardWidthPx,
}: {
  entity: InstagramContentEntity;
  viewMode: SearchLogicState["viewMode"];
  cardWidthPx: number;
}): number => {
  if (viewMode === "list") {
    return hasInstagramMedia(entity)
      ? INSTAGRAM_POST_LIST_MEDIA_ESTIMATED_HEIGHT_PX
      : SEARCH_RESULTS_LIST_ESTIMATED_ITEM_HEIGHT_PX;
  }
  if (hasInstagramMedia(entity)) {
    return Math.max(260, Math.round(cardWidthPx * (5 / 4)));
  }
  const captionHeightPx = estimatePrepaintTextHeightPx({
    text: entity.caption,
    widthPx: cardWidthPx,
    collapsedLineCount: INSTAGRAM_POST_GRID_COLLAPSED_CAPTION_LINES,
  });
  return INSTAGRAM_POST_GRID_BASE_ESTIMATED_HEIGHT_PX + captionHeightPx;
};
const getSearchResultContentEstimatedHeightPx = ({
  item,
  viewMode,
  cardWidthPx,
}: {
  item: SearchResultsListItem;
  viewMode: SearchLogicState["viewMode"];
  cardWidthPx: number;
}): number | undefined => {
  if (isSearchResultsPromoItem(item)) {
    return undefined;
  }
  if (item.type === "instagramProfile") {
    return estimateInstagramProfileResultHeightPx({
      entity: item as InstagramProfileContentEntity,
      viewMode,
      cardWidthPx,
    });
  }
  if (item.type === "instagram") {
    return estimateInstagramPostResultHeightPx({
      entity: item as InstagramContentEntity,
      viewMode,
      cardWidthPx,
    });
  }
  return undefined;
};
const getSearchResultHeightMeasurementSignature = (
  item: SearchResultEntity,
): string => {
  const baseSignature = [
    item.type,
    item.isFake === true ? item.fakeType : "",
    item.pendingSearchEntryLoadState ?? "",
    item.pendingSearchEntryDisplay ?? "",
  ];
  if (item.type === "instagramProfile") {
    const entity = item as InstagramProfileContentEntity;
    return [
      ...baseSignature,
      entity.description?.trim() ?? "",
      entity.is_verified === true ? "verified" : "",
      entity.bio_links?.join("\u001f") ?? "",
      entity.follower_count ?? "",
      entity.following_count ?? "",
    ].join("|");
  }
  if (item.type === "instagram") {
    const entity = item as InstagramContentEntity;
    return [
      ...baseSignature,
      entity.caption?.trim() ?? "",
      entity.media?.length ?? 0,
    ].join("|");
  }
  return baseSignature.join("|");
};
export const getEffectiveSearchResultEntityForHeight = ({
  item,
  contentEntitiesById,
}: {
  item: SearchResultsListItem;
  contentEntitiesById: Record<string, ContentEntity>;
}): SearchResultEntity | undefined => {
  if (isSearchResultsPromoItem(item)) {
    return undefined;
  }
  const selectionContentId = (item as SelectedSearchResultEntity)
    .selectedResultContentId;
  const hydratedEntity =
    contentEntitiesById[item.id] ??
    (selectionContentId ? contentEntitiesById[selectionContentId] : undefined);
  return getEffectiveSearchResultEntity({
    entity: item,
    hydratedEntity: hydratedEntity,
  });
};
export const buildGridItemHeightMeasurementKey = ({
  item,
  itemKey,
  effectiveEntity,
}: {
  item: SearchResultsListItem;
  itemKey: string;
  effectiveEntity: SearchResultEntity | undefined;
}): string => {
  if (isSearchResultsPromoItem(item)) {
    return itemKey;
  }
  return `${itemKey}:${getSearchResultHeightMeasurementSignature(effectiveEntity ?? item)}`;
};
export const estimateSearchResultsVirtualItemSize = ({
  virtualListItem,
  resultsViewMode,
  cardWidthPx,
  measuredGridItemHeightsByKey,
  gridItemHeightMeasurementLayoutKey,
  runtimeConfig,
  logger,
  getGridItemHeightMeasurementKey,
  getEffectiveSearchResultEntityForMeasurement,
  getGridCardHeightModelContext,
}: {
  virtualListItem: SearchResultsVirtualItem | undefined;
  resultsViewMode: "list" | "grid";
  cardWidthPx: number;
  measuredGridItemHeightsByKey: Record<string, MeasuredGridItemHeight>;
  gridItemHeightMeasurementLayoutKey: string;
  runtimeConfig: ExtUIContextType["services"]["runtimeConfig"];
  logger: ExtUIContextType["services"]["logger"];
  getGridItemHeightMeasurementKey: (item: SearchResultsListItem) => string;
  getEffectiveSearchResultEntityForMeasurement: (
    item: SearchResultsListItem,
  ) => SearchResultEntity | undefined;
  getGridCardHeightModelContext: (
    entity: SearchResultEntity,
  ) => GridCardHeightModelContext;
}): number => {
  if (virtualListItem?.kind === "grid-pagination-skeleton") {
    return getSearchResultsGridLoadingSkeletonEstimatedHeightPx(
      virtualListItem.skeletonIndex,
      cardWidthPx,
    );
  }
  const item =
    virtualListItem?.kind === "result" ? virtualListItem.item : undefined;
  if (item != null && isSearchResultsPromoItem(item)) {
    return SEARCH_RESULTS_LIST_ESTIMATED_ITEM_HEIGHT_PX;
  }
  if (resultsViewMode === "grid" && item != null) {
    const effectiveEstimateEntity =
      getEffectiveSearchResultEntityForMeasurement(item) ?? item;
    const modelHeight = computeLoadedGridResultCardHeight(
      effectiveEstimateEntity,
      getGridCardHeightModelContext(effectiveEstimateEntity),
    );
    const hasModelHeight =
      modelHeight != null &&
      Number.isFinite(modelHeight.heightPx) &&
      modelHeight.heightPx > 0;
    if (hasModelHeight && modelHeight.kind === "exact") {
      return modelHeight.heightPx;
    }
    const measurement =
      measuredGridItemHeightsByKey[getGridItemHeightMeasurementKey(item)];
    if (
      measurement != null &&
      measurement.layoutKey === gridItemHeightMeasurementLayoutKey &&
      Number.isFinite(measurement.height) &&
      measurement.height > 0
    ) {
      return measurement.height;
    }
    if (hasModelHeight) {
      return modelHeight.heightPx;
    }
  }
  if (virtualListItem?.kind === "result") {
    const effectiveEstimateEntity =
      getEffectiveSearchResultEntityForMeasurement(virtualListItem.item) ??
      virtualListItem.item;
    const contentEstimate = getSearchResultContentEstimatedHeightPx({
      item: effectiveEstimateEntity,
      viewMode: resultsViewMode,
      cardWidthPx,
    });
    if (
      contentEstimate != null &&
      Number.isFinite(contentEstimate) &&
      contentEstimate > 0
    ) {
      return contentEstimate;
    }
    if (
      resultsViewMode === "grid" &&
      !isSearchResultsPromoItem(effectiveEstimateEntity) &&
      isEmulator(runtimeConfig) &&
      !warnedMissingSearchResultHeightEstimateContentTypes.has(
        effectiveEstimateEntity.type,
      )
    ) {
      warnedMissingSearchResultHeightEstimateContentTypes.add(
        effectiveEstimateEntity.type,
      );
      logger.warn(
        "Search result uses the generic grid height estimate. Add a pre-paint height estimator before shipping new card layouts.",
        { contentType: effectiveEstimateEntity.type },
      );
    }
  }
  return resultsViewMode === "grid"
    ? SEARCH_RESULTS_GRID_ESTIMATED_ITEM_HEIGHT_PX
    : SEARCH_RESULTS_LIST_ESTIMATED_ITEM_HEIGHT_PX;
};
