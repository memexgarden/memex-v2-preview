import type {
  GridCardHeightInput,
  GridCardHeightModelContext,
  GridCardHeightResult,
} from "./grid-card-height-types";
import {
  SM_BREAKPOINT_PX,
  mergeDisplaySnippets,
} from "./grid-card-height-layout";
import type { SearchResultEntity } from "../../types";
import { createGridCardHeightFinalizer } from "./grid-card-height-finalize";
import {
  estimateAnnotationCardHeight,
  estimateBookCardHeight,
  estimateChatThreadCardHeight,
  estimateImageCardHeight,
  estimatePdfCardHeight,
  estimateSelectorCardHeight,
  estimateWebCardHeight,
} from "./grid-card-height-documents";
import {
  estimateInstagramCardHeight,
  estimateLinkedInCardHeight,
  estimateSocialPostCardHeight,
} from "./grid-card-height-social-posts";
import {
  estimateInstagramProfileCardHeight,
  estimateProfileCardHeight,
  estimateRumbleChannelCardHeight,
  estimateSubstackPublicationCardHeight,
} from "./grid-card-height-profiles";
import {
  estimateRumbleCardHeight,
  estimateTiktokCardHeight,
  estimateYoutubeCardHeight,
} from "./grid-card-height-videos";

const FALLBACK_GRID_HEIGHT_PX = 260;
const MEDIA_HORIZONTAL_INSET_PX = 12;

/**
 * Computes a grid result card's pixel height from its data and column width.
 * Uses `@chenglou/pretext` for text bodies (and tag pill wrapping), exact CSS
 * aspect ratios for media boxes, and fixed chrome heights for headers/frames.
 */
export const computeGridResultCardHeight = (
  entity: SearchResultEntity,
  context: GridCardHeightModelContext,
): GridCardHeightResult => {
  const { cardWidthPx } = context;
  if (!Number.isFinite(cardWidthPx) || cardWidthPx <= 0) {
    return {
      kind: "estimate",
      heightPx: FALLBACK_GRID_HEIGHT_PX,
      reason: "invalid-card-width",
    };
  }
  const viewportWidthPx =
    context.viewportWidthPx ??
    (typeof window !== "undefined" ? window.innerWidth : 1024);
  const isSmallViewport = viewportWidthPx < SM_BREAKPOINT_PX;
  const mediaWidthPx = Math.max(0, cardWidthPx - MEDIA_HORIZONTAL_INSET_PX);

  // Custom overrides, force-expanded cards, or pending fake cards fall back to DOM measurement.
  if (
    context.hasCardOverrides === true ||
    context.isForceExpanded === true ||
    context.isSavingEntity === true ||
    entity.isFake === true
  ) {
    return {
      kind: "estimate",
      heightPx: FALLBACK_GRID_HEIGHT_PX,
      reason:
        entity.isFake === true
          ? "pending-fake-entity"
          : context.isSavingEntity === true
            ? "streaming-url-import"
            : "card-override-or-expanded",
    };
  }

  const hasActiveQuery = (context.query?.trim().length ?? 0) > 0;
  const shouldShowChunkPreviews =
    (context.previewMode ?? "chunks") === "chunks" && hasActiveQuery;
  const displaySnippets = shouldShowChunkPreviews
    ? mergeDisplaySnippets({
        snippets: context.snippets,
        chunkMatches: entity.searchChunkMatches,
      })
    : [];

  const finalize = createGridCardHeightFinalizer({
    entity,
    context,
    cardWidthPx,
    viewportWidthPx,
    isSmallViewport,
  });
  const input: GridCardHeightInput = {
    entity,
    context,
    cardWidthPx,
    mediaWidthPx,
    isSmallViewport,
    displaySnippets,
    finalize,
  };

  switch (entity.type) {
    case "web":
    case "substack":
    case "chatgpt":
    case "claude":
      return estimateWebCardHeight(input);
    case "pdf":
      return estimatePdfCardHeight(input);
    case "youtube":
    case "youtubeShorts":
      return estimateYoutubeCardHeight(input);
    case "rumble":
      return estimateRumbleCardHeight(input);
    case "tiktok":
      return estimateTiktokCardHeight(input);
    case "image":
      return estimateImageCardHeight(input);
    case "chatThread":
      return estimateChatThreadCardHeight(input);
    case "twitter":
    case "reddit":
    case "facebook":
      return estimateSocialPostCardHeight(input);
    case "instagram":
      return estimateInstagramCardHeight(input);
    case "linkedin":
      return estimateLinkedInCardHeight(input);
    case "instagramProfile":
      return estimateInstagramProfileCardHeight(input);
    case "rumbleChannel":
      return estimateRumbleChannelCardHeight(input);
    case "twitterProfile":
    case "youtubeChannel":
    case "subreddit":
    case "linkedinProfile":
    case "linkedinCompany":
      return estimateProfileCardHeight(input);
    case "substackPublication":
      return estimateSubstackPublicationCardHeight(input);
    case "book":
    case "audiobook":
      return estimateBookCardHeight(input);
    case "annotation":
      return estimateAnnotationCardHeight(input);
    case "selector":
      return estimateSelectorCardHeight(input);
    default:
      return {
        kind: "estimate",
        heightPx: FALLBACK_GRID_HEIGHT_PX,
        reason: "unknown-content-type",
      };
  }
};

/**
 * Warms the pretext text layout caches for a slice of grid items during idle
 * time so scrolling into them and mounting their cards is instant.
 */
export const warmGridCardHeights = (
  entities: ReadonlyArray<SearchResultEntity>,
  getContext: (entity: SearchResultEntity) => GridCardHeightModelContext,
): void => {
  for (const entity of entities) {
    computeGridResultCardHeight(entity, getContext(entity));
  }
};
