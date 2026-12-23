import type { ContentEntity } from "@app/common/features/page-interactions/types";
import type { SearchResultDateFormatConfig } from "@app/common/features/users/types";
import type React from "react";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type { MemexContentEntityResolver } from "@/features/core/utils/content-entity-resolver";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import type { RuntimeConfig } from "@app/common/features/core/utils/runtime-config";
import type {
  ResultCardChildren,
  ResultCardDataProps,
  ResultCardResolvedProps,
  ResultCardShrinkMode,
  UniversalResultCardResolvedProps,
} from "../result-cards/result-card-types";
import {
  SHRUNK_TEXT_LINES_WITH_MEDIA,
  SHRUNK_TEXT_LINES_WITHOUT_MEDIA,
  type BookTitleSectionVisibility,
} from "../result-cards/constants";
import type { ResultCardTextBodyLayout } from "../result-cards/utils/text-body-layout";
import type {
  ResultCardActions,
  ResultCardViewMode,
} from "../result-cards/logic";
import type { CachedImageSourceMode } from "@/features/image-support/ui/cached-image";
import type {
  ResultCardAnnotationHydrationState,
  SearchResultPreviewMode,
} from "../result-cards/utils/top-level-helpers";
import type { SearchResultEntity } from "../search-container/logic";
import type { SearchSnippet } from "../search-container/search-logic-types";

export type ContentTypeRenderSpec = {
  children?: ResultCardChildren;
  media?: React.ReactNode;
  beforeTags?: React.ReactNode | null;
  footerActions?: React.ReactNode;
  shouldRenderDatePillInMetadataFooterForList?: boolean;
  actionsPosition?: "center-right" | "top-right";
  tooltip?: string;
  shrinkMode?: ResultCardShrinkMode;
  collapsedTextLines?: number;
  fixedCollapsedHeight?: number;
  forceShrinkable?: boolean;
  forceExpanded?: boolean;
  forceOverlayMetadataFooter?: boolean;
  useOverlayCollapseControl?: boolean;
  wrapListContentColumn?: boolean;
  preserveTagsWhenShrunk?: boolean;
  suppressRowMediaPlaceholder?: boolean;
  usesNestedRowMediaSlots?: boolean;
  /** The text body's layout, so the shrink state is known before the first render. Null: measure the DOM. */
  pretextTextBody?: ResultCardTextBodyLayout | null;
  cardOnClick?: (e?: React.MouseEvent) => void;
  annotationPreviewShrinkMetadata?: {
    isShrinkable: boolean;
  };
  returnNull?: boolean;
};

export type ContentTypeRenderParams = {
  entity: ContentEntity;
  props: UniversalResultCardResolvedProps;
  cardDataProps: ResultCardDataProps;
  actions?: ResultCardActions;
  query: string;
  viewMode?: ResultCardViewMode;
  uiContext: "notes" | "search-results";
  previewMode: SearchResultPreviewMode;
  snippets: SearchSnippet[];
  previewChunkMatches: SearchResultEntity["searchChunkMatches"] | undefined;
  matchedMediaIndices: Set<number>;
  hasImageBackedMatch: boolean;
  pendingImageUpload: SearchResultEntity["pendingImageUpload"];
  isPendingSearchEntry: boolean;
  pendingSearchEntryLoadState: SearchResultEntity["pendingSearchEntryLoadState"];
  pendingSearchEntryDisplay: SearchResultEntity["pendingSearchEntryDisplay"];
  pendingSearchEntryErrorMessage?: string;
  pendingSearchEntryFailedUrlInboxEntryId?: string;
  shouldRenderPendingSearchEntryEntity: boolean;
  shouldShowPendingAuthorImageLoading: boolean;
  isStreamingImport?: boolean;
  bgModules?: ExtUIContextType["bgModules"];
  runtimeConfig: RuntimeConfig;
  searchResultDateFormat?: SearchResultDateFormatConfig;
  contentEntitiesById: Record<string, ContentEntity>;
  referencesByContentEntityId: ExtUIContextType["globalState"]["referencesByContentEntityId"];
  currentUserId?: string;
  currentContentEntityId?: string;
  readOnlyEditorRuntime?: ExtUIContextType;
  contentEntityResolver?: MemexContentEntityResolver;
  suppressedAnnotationReferenceEntityIds?: string[];
  annotationHydrationState?: ResultCardAnnotationHydrationState;
  quotedContentLoad?: { referenceId: string | null; state: TaskState };
  openChatThread: (params: {
    event?: React.MouseEvent;
    agentSessionId: string;
  }) => void;
  handleYoutubeSegmentClick: (params: {
    offset: number;
    youtubeId: string;
  }) => void;
  bookTitleSectionVisibility: BookTitleSectionVisibility;
  bookCoverImageSourceMode: CachedImageSourceMode;
  initialShrinkMode: ResultCardShrinkMode;
  initialCollapsedTextLines?: number;
  initialTooltip?: string;
  initialCardOnClick: (e?: React.MouseEvent) => void;
  NestedResultCard: React.ComponentType<ResultCardResolvedProps>;
};

export const applyAdaptiveTextBodyShrink = (
  spec: ContentTypeRenderSpec,
  params: ContentTypeRenderParams,
) => {
  if (params.props.shrinkMode == null) {
    spec.shrinkMode = "text-body";
  }
  spec.collapsedTextLines ??=
    spec.media != null
      ? SHRUNK_TEXT_LINES_WITH_MEDIA
      : SHRUNK_TEXT_LINES_WITHOUT_MEDIA;
};
