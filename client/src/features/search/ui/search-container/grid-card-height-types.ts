import type {
  ContentEntity,
  TagEntity,
} from "@app/common/features/page-interactions/types";
import type { SearchResultEntity } from "../../types";
import type { SearchSnippet } from "./search-logic-types";

/**
 * Result of computing a grid result card's height from its data and width.
 * - `exact`: all vertical boxes (chrome, header, text body via pretext, media
 *   aspect ratio / fixed frame, tags) are known from data, so pagination does
 *   not need an offscreen DOM measurement before placing the card.
 * - `estimate`: some part of the card cannot be determined reliably from data
 *   alone (e.g. rich Markdown, LaTeX, annotation references, overrides); the
 *   height is still a strong estimate, and pagination measures only this card.
 */
export type GridCardHeightResult =
  | { kind: "exact"; heightPx: number }
  | { kind: "estimate"; heightPx: number; reason: string };

export type GridCardHeightModelContext = {
  cardWidthPx: number;
  /** Viewport width in px (used for responsive `sm:` pill/badge heights). */
  viewportWidthPx?: number;
  query?: string;
  previewMode?: "chunks" | "original-content";
  snippets?: SearchSnippet[];
  contentEntitiesById?: Record<string, ContentEntity>;
  referencesByContentEntityId?: Record<
    string,
    { contentEntityIds?: readonly unknown[] } | undefined
  >;
  tagEntitiesById?: Record<string, TagEntity>;
  isLoadingTags?: boolean;
  currentUserId?: string;
  userId?: string;
  hideMetadataFooter?: boolean;
  hasCardOverrides?: boolean;
  isForceExpanded?: boolean;
  isAutoTagging?: boolean;
  hasAutoTaggingFailure?: boolean;
  isSavingEntity?: boolean;
};

/** The boxes of one card that its height model found. */
export type GridCardHeightFinalizeParams = {
  hasMedia: boolean;
  hasChildren: boolean;
  childrenHeightPx: number;
  mediaHeightPx: number;
  exact: boolean;
  isCompact?: boolean;
  reason?: string;
};

/** What the height model of one card type reads. */
export type GridCardHeightInput = {
  entity: SearchResultEntity;
  context: GridCardHeightModelContext;
  cardWidthPx: number;
  mediaWidthPx: number;
  isSmallViewport: boolean;
  displaySnippets: SearchSnippet[];
  finalize: (params: GridCardHeightFinalizeParams) => GridCardHeightResult;
};
