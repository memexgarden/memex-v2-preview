import { GRID_RESULT_CARD_TAG_PILL_HEIGHT_PX } from "../result-cards/constants";
import type {
  GridCardHeightFinalizeParams,
  GridCardHeightModelContext,
  GridCardHeightResult,
} from "./grid-card-height-types";
import {
  RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX,
  measureSingleLineTextWidthPx,
} from "../result-cards/utils/text-body-layout";
import { SM_BREAKPOINT_PX } from "./grid-card-height-layout";
import {
  SPECIAL_TAG_TYPE_TO_NAME,
  getSpecialTagTypeFromTag,
} from "@app/common/features/page-interactions/constants";
import type { SearchResultEntity } from "../../types";
import {
  formatSearchResultDate,
  resolveSearchResultDateValue,
} from "../result-cards/utils/format-search-result-date";

const TAG_FONT_DESKTOP = '500 14px "Cal Sans"';

const TAG_FONT_MOBILE = '500 16px "Cal Sans"';

const INLINE_DATE_FOOTER_DESKTOP_PX = 30;

const INLINE_DATE_FOOTER_MOBILE_PX = 34;

const COMPACT_INLINE_DATE_FOOTER_DESKTOP_PX = 32;

const COMPACT_INLINE_DATE_FOOTER_MOBILE_PX = 36;

// Card frame chrome (verified against ResultCardFrame + HeightStabilizedContent):
// - Without media: Card border (2) + CardPanel p-3 (24) = 26
// - With media & children: CardFrame border (2) + CardPanel p-1 (8) + text-section pt-2 (8) + media-slot pt-3 (12) + media Card border (2) = 32
// - With media & no children: CardFrame border (2) + CardPanel p-1 (8) + media Card border (2) = 12
const FRAME_CHROME_NO_MEDIA_PX = 26;

const FRAME_CHROME_WITH_MEDIA_AND_TEXT_PX = 32;

const FRAME_CHROME_MEDIA_ONLY_PX = 12;

// Tag slot chrome:
// - tags-slot wrapper: media != null ? pb-2 (8) : 0
// - inner flex wrapper: py-2 (16)
// - TagPillGroup: flex-wrap gap-1 (4px horizontal & vertical gap)
// - Each tag Group has `[&_[data-result-card-tag-pill='true']]:h-6` (24px)
const TAG_SLOT_PADDING_Y_PX = 16;

const TAG_SLOT_MEDIA_PADDING_BOTTOM_PX = 8;

const TAG_PILL_GAP_PX = 4;

const PENDING_TAG_SKELETON_WIDTH_PX = 64;

// Small button padding (18px), border (2px), icon (12px), and card pill gap (2px).
const TAG_PILL_HORIZONTAL_CHROME_PX = 34;

const estimateTagSlotHeight = (params: {
  entity: SearchResultEntity;
  hasMedia: boolean;
  cardWidthPx: number;
  viewportWidthPx: number;
  context: GridCardHeightModelContext;
}): { exact: boolean; heightPx: number; reason?: string } => {
  const { entity, hasMedia, cardWidthPx, viewportWidthPx, context } = params;
  if (context.hideMetadataFooter === true) {
    return { exact: true, heightPx: 0 };
  }
  if (
    context.isAutoTagging === true ||
    context.hasAutoTaggingFailure === true ||
    entity.relevanceScore != null ||
    entity.pendingImageUpload?.status === "failed" ||
    entity.pendingPdfImport?.status === "failed" ||
    entity.kindleImportSaveState != null ||
    (entity.fakeType === "pending-search-entry" &&
      entity.pendingSearchEntryDisplay === "entity" &&
      (entity.pendingSearchEntryLoadState ?? "running") === "running")
  ) {
    return {
      exact: false,
      heightPx:
        TAG_SLOT_PADDING_Y_PX +
        GRID_RESULT_CARD_TAG_PILL_HEIGHT_PX +
        (hasMedia ? TAG_SLOT_MEDIA_PADDING_BOTTOM_PX : 0),
      reason: "status-or-relevance-pill",
    };
  }
  const cachedEntity = context.contentEntitiesById?.[entity.id];
  const cachedTagIds = cachedEntity?.tag_ids;
  const entityTagIds = entity.tag_ids;
  const resultTagIds =
    cachedTagIds != null && cachedTagIds.length > 0
      ? cachedTagIds
      : entityTagIds != null && entityTagIds.length > 0
        ? entityTagIds
        : (entityTagIds ?? []);
  // The browse card reserves one row. The tag slot measures any change
  // once the names arrive and updates just its virtual item.
  if (entity.hasStreamedBrowseDetails && resultTagIds.length > 0) {
    return {
      exact: true,
      heightPx:
        TAG_SLOT_PADDING_Y_PX +
        GRID_RESULT_CARD_TAG_PILL_HEIGHT_PX +
        (hasMedia ? TAG_SLOT_MEDIA_PADDING_BOTTOM_PX : 0),
    };
  }
  const isLoadingTags = context.isLoadingTags === true;
  const tagEntitiesById = context.tagEntitiesById ?? {};
  const pillWidths: number[] = [];
  const tagFont =
    viewportWidthPx < SM_BREAKPOINT_PX ? TAG_FONT_MOBILE : TAG_FONT_DESKTOP;
  for (const tagId of resultTagIds) {
    const tag = tagEntitiesById[tagId];
    if (tag != null) {
      if (tag.hidden === true) {
        continue;
      }
      const specialType = getSpecialTagTypeFromTag(tag);
      const label =
        specialType != null ? SPECIAL_TAG_TYPE_TO_NAME[specialType] : tag.name;
      const textWidth = measureSingleLineTextWidthPx(label, tagFont);
      pillWidths.push(Math.ceil(textWidth + TAG_PILL_HORIZONTAL_CHROME_PX));
    } else if (isLoadingTags) {
      pillWidths.push(PENDING_TAG_SKELETON_WIDTH_PX);
    }
  }
  if (pillWidths.length === 0) {
    return { exact: true, heightPx: 0 };
  }
  const availableWidth = Math.max(
    1,
    cardWidthPx - RESULT_CARD_TEXT_BODY_HORIZONTAL_INSET_PX,
  );
  let rowCount = 1;
  let currentRowWidth = 0;
  for (const pillWidth of pillWidths) {
    const clampedPillWidth = Math.min(pillWidth, availableWidth);
    if (currentRowWidth === 0) {
      currentRowWidth = clampedPillWidth;
    } else if (
      currentRowWidth + TAG_PILL_GAP_PX + clampedPillWidth <=
      availableWidth
    ) {
      currentRowWidth += TAG_PILL_GAP_PX + clampedPillWidth;
    } else {
      rowCount += 1;
      currentRowWidth = clampedPillWidth;
    }
  }
  const pillsHeightPx =
    rowCount * GRID_RESULT_CARD_TAG_PILL_HEIGHT_PX +
    (rowCount - 1) * TAG_PILL_GAP_PX;
  const totalHeightPx =
    TAG_SLOT_PADDING_Y_PX +
    pillsHeightPx +
    (hasMedia ? TAG_SLOT_MEDIA_PADDING_BOTTOM_PX : 0);
  return { exact: true, heightPx: totalHeightPx };
};

const hasGridDatePill = (entity: SearchResultEntity): boolean => {
  if (entity.unsaved === true) {
    return false;
  }
  const { dateValue } = resolveSearchResultDateValue(
    entity as SearchResultEntity & { published_at?: unknown },
  );
  return formatSearchResultDate(dateValue).length > 0;
};

/**
 * Creates the last step of a card's height model: the frame chrome, the tag
 * slot and the inline date pill around the card's own boxes.
 */
export const createGridCardHeightFinalizer =
  ({
    entity,
    context,
    cardWidthPx,
    viewportWidthPx,
    isSmallViewport,
  }: {
    entity: SearchResultEntity;
    context: GridCardHeightModelContext;
    cardWidthPx: number;
    viewportWidthPx: number;
    isSmallViewport: boolean;
  }) =>
  (params: GridCardHeightFinalizeParams): GridCardHeightResult => {
    const frameChromePx = !params.hasMedia
      ? FRAME_CHROME_NO_MEDIA_PX
      : params.hasChildren
        ? FRAME_CHROME_WITH_MEDIA_AND_TEXT_PX
        : FRAME_CHROME_MEDIA_ONLY_PX;
    const tagsResult = estimateTagSlotHeight({
      entity,
      hasMedia: params.hasMedia,
      cardWidthPx,
      viewportWidthPx,
      context,
    });
    const hasInlineDatePill =
      !params.hasMedia &&
      context.hideMetadataFooter !== true &&
      hasGridDatePill(entity);
    const inlineDateFooterPx = hasInlineDatePill
      ? params.isCompact === true
        ? isSmallViewport
          ? COMPACT_INLINE_DATE_FOOTER_MOBILE_PX
          : COMPACT_INLINE_DATE_FOOTER_DESKTOP_PX
        : isSmallViewport
          ? INLINE_DATE_FOOTER_MOBILE_PX
          : INLINE_DATE_FOOTER_DESKTOP_PX
      : 0;
    const totalHeightPx =
      Math.round(
        (frameChromePx +
          params.childrenHeightPx +
          tagsResult.heightPx +
          params.mediaHeightPx +
          inlineDateFooterPx) *
          100,
      ) / 100;
    if (params.exact && tagsResult.exact) {
      return { kind: "exact", heightPx: totalHeightPx };
    }
    return {
      kind: "estimate",
      heightPx: totalHeightPx,
      reason: params.reason ?? tagsResult.reason ?? "unknown",
    };
  };
