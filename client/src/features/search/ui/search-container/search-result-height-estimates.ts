import { RESULT_CARD_COLLAPSED_CONTENT_HEIGHT_PX } from "../result-cards/constants";
import { SearchResultEntity } from "./logic";
import { type SearchLogicState } from "./search-logic-types";
import { estimatePrepaintTextHeightPx } from "./prepaint-text-height";
import { SEARCH_RESULTS_GRID_ESTIMATED_ITEM_HEIGHT_PX } from "./search-results-loading-specs";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import { isEmulator } from "@/features/core/utils/env";
import type {
  ContentEntity,
  InstagramContentEntity,
  InstagramProfileContentEntity,
} from "@app/common/features/page-interactions/types";

export const SEARCH_RESULTS_LIST_ESTIMATED_ITEM_HEIGHT_PX =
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
  item: SearchResultEntity;
  viewMode: SearchLogicState["viewMode"];
  cardWidthPx: number;
}): number | undefined => {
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
export const buildGridItemHeightMeasurementKey = ({
  itemKey,
  effectiveEntity,
}: {
  itemKey: string;
  effectiveEntity: SearchResultEntity;
}): string =>
  `${itemKey}:${getSearchResultHeightMeasurementSignature(effectiveEntity)}`;
/** The height of a card that the grid card height model gave no height for. */
export const estimateSearchResultHeightWithoutModel = ({
  entity,
  viewMode,
  cardWidthPx,
  runtimeConfig,
  logger,
}: {
  entity: SearchResultEntity;
  viewMode: "list" | "grid";
  cardWidthPx: number;
  runtimeConfig: ExtUIContextType["services"]["runtimeConfig"];
  logger: ExtUIContextType["services"]["logger"];
}): number => {
  const contentEstimate = getSearchResultContentEstimatedHeightPx({
    item: entity,
    viewMode,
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
    viewMode === "grid" &&
    isEmulator(runtimeConfig) &&
    !warnedMissingSearchResultHeightEstimateContentTypes.has(entity.type)
  ) {
    warnedMissingSearchResultHeightEstimateContentTypes.add(entity.type);
    logger.warn(
      "Search result uses the generic grid height estimate. Add a pre-paint height estimator before shipping new card layouts.",
      { contentType: entity.type },
    );
  }
  return viewMode === "grid"
    ? SEARCH_RESULTS_GRID_ESTIMATED_ITEM_HEIGHT_PX
    : SEARCH_RESULTS_LIST_ESTIMATED_ITEM_HEIGHT_PX;
};
