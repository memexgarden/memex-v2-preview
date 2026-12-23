import { type ResultCardTextBodyLayout } from "./utils/text-body-layout";
import {
  type ResultCardAnnotationHydrationState,
  type SearchResultPreviewMode,
} from "./utils/top-level-helpers";
import { type CachedImageSourceMode } from "@/features/image-support/ui/cached-image";
import type { ResultCardActions, ResultCardViewMode } from "./logic-state";
import { type BookTitleSectionVisibility } from "./constants";
import { SearchResultEntity } from "../search-container/logic";
import {
  SearchSnippet,
  SearchLogicDependencies,
} from "../search-container/search-logic-types";
import type { MemexContentEntityResolver } from "@/features/core/utils/content-entity-resolver";
import type { MemexEditorRef } from "@/features/editor/types";
import type {
  EditorConfirmEditOptions,
  DashboardViewType,
} from "@/features/dashboard/types";
import { type SearchResultDateFormatConfig } from "@app/common/features/users/types";
import {
  TagEntity,
  ContentEntity,
} from "@app/common/features/page-interactions/types";
import { type ResultCardSelectionModeSource } from "./selection-mode";
import { type MouseEvent, type ReactNode, type Ref } from "react";
import { ExtUIContextType } from "@/features/core/live/ui/types";
export type ResultCardDataProps = {
  services?: ExtUIContextType["services"];
  bgModules?: ExtUIContextType["bgModules"];
  events?: ExtUIContextType["events"];
  globalLogic?: ExtUIContextType["globalLogic"];
  contentEntitiesById?: Record<string, ContentEntity>;
  referencesByContentEntityId?: ExtUIContextType["globalState"]["referencesByContentEntityId"];
  tagEntitiesById?: Record<string, TagEntity>;
  currentUserId?: string;
  deviceInfo?: ExtUIContextType["globalState"]["deviceInfo"];
  searchResultDateFormat?: SearchResultDateFormatConfig;
  hasShadowRoot?: boolean;
  shadowRoot?: ShadowRoot;
  addContentEntitiesToCache?: (entities: ContentEntity[]) => void;
  openVideoMiniPlayer?: ExtUIContextType["globalLogic"]["openVideoMiniPlayer"];
  emitEvent?: ExtUIContextType["events"]["emitDetached"];
  onRequestModeChange?: SearchLogicDependencies["onRequestModeChange"];
  contentEntityResolver?: MemexContentEntityResolver;
  maxExpandedHeight?: string;
};
type UniversalResultCardDependencyProps =
  | {
      useExplicitDataOnly: true;
      context: ExtUIContextType;
    }
  | {
      useExplicitDataOnly: true;
      services: ExtUIContextType["services"];
      context?: ExtUIContextType;
    }
  | {
      useExplicitDataOnly?: false;
      context?: ExtUIContextType;
    };
type UniversalResultCardBaseProps = ResultCardDataProps & {
  contentId?: string;
  selectionContentId?: string;
  entity?: SearchResultEntity;
  currentContentEntityId?: string;
  suppressedAnnotationReferenceEntityIds?: string[];
  actions?: ResultCardActions;
  index?: number;
  disableActions?: boolean;
  suppressActionControls?: boolean;
  selectOnlyInteractions?: boolean;
  query?: string;
  snippets?: SearchSnippet[];
  viewMode?: ResultCardViewMode;
  annotationHydrationState?: ResultCardAnnotationHydrationState;
  selectionMode?: ResultCardSelectionModeSource;
  isMultiSelected?: boolean;
  hasFocusedResult?: boolean;
  uiContext?: "notes" | "search-results";
  previewMode?: SearchResultPreviewMode;
  disableClickToExpand?: boolean;
  forceExpanded?: boolean;
  isAnnotationEditing?: boolean;
  /** Without the card's own surface, for a popup that is the card. */
  frameless?: boolean;
  annotationEditorId?: string;
  annotationEditorRef?: Ref<MemexEditorRef>;
  onAnnotationEditConfirm?: (options?: EditorConfirmEditOptions) => void;
  onAnnotationEditCancel?: () => void;
  contentHeader?: ReactNode;
  suppressAnnotationAuthorHeader?: boolean;
  footerHeader?: ReactNode;
  footerActions?: ReactNode;
  stickyMetadataFooter?: boolean;
  footerOverride?: ReactNode;
  customActionItems?: ReactNode;
  customMobileActionItems?: ReactNode;
  isSharedSearchMode?: boolean;
  hideMetadataFooter?: boolean;
  onClick?: ResultCardProps["onClick"];
  onDoubleClick?: (e?: MouseEvent) => void;
  onSegmentClick?: (offset: number) => void;
  /** The URL a click on the card opens; the card then renders a link to it. */
  getLinkUrl?: () => string | null;
  onEdit?: () => void;
  shrinkMode?: ResultCardShrinkMode;
  collapsedTextLines?: number;
  widthMeasurementKey?: number;
  heightMeasurementKey?: string;
  onFrameElementChange?: (element: HTMLDivElement | null) => void;
  onResultCardHeightMayChange?: ResultCardHeightChangeHandler;
  annotationContentReadinessKey?: string;
  onAnnotationContentReady?: (readinessKey: string) => void;
  bookTitleSectionVisibility?: BookTitleSectionVisibility;
  bookCoverImageSourceMode?: CachedImageSourceMode;
  [key: string]: unknown;
};
export type UniversalResultCardProps = UniversalResultCardBaseProps &
  UniversalResultCardDependencyProps;
export type UniversalResultCardResolvedProps = UniversalResultCardBaseProps & {
  context?: ExtUIContextType;
};
type ResultCardContentRenderParams = {
  isCompact: boolean;
  isCardExpanded: boolean;
  isPreviewCollapsed: boolean;
  textBodyRef: Ref<HTMLDivElement>;
  isTextBodyClamped: boolean;
  collapsedTextLines: number;
  listMetadataTags?: ReactNode;
  onShrinkMeasurementPending: () => void;
  onContentReadyForShrinkMeasurement: () => void;
};
export type ResultCardChildren =
  ReactNode | ((params: ResultCardContentRenderParams) => ReactNode);
export type ResultCardHeightChangeHandler = (
  key: string,
  reason?: "expanded" | "collapsed" | "tags",
) => void;
export type ResultCardShrinkMode =
  "fixed-card" | "text-body" | "annotation-preview" | "none";
export type ResultCardProps = ResultCardDataProps & {
  entity: SearchResultEntity;
  selectionContentId?: string;
  children: ResultCardChildren;
  isSelected?: boolean;
  onClick: (e?: MouseEvent) => void;
  getLinkUrl?: () => string | null;
  onDoubleClick?: (e?: MouseEvent) => void;
  onEdit?: () => void;
  onDelete?: () => void;
  onCopy?: () => Promise<boolean>;
  getCopyText?: () => Promise<string | null>;
  onCopyEmbedLink?: () => Promise<boolean>;
  tooltip?: string;
  actions?: ReactNode;
  resultActions?: ResultCardActions;
  beforeTags?: ReactNode;
  afterTags?: ReactNode;
  media?: ReactNode;
  actionsPosition?: "center-right" | "top-right";
  uiContext?: "notes" | "search-results";
  displayContext?: SearchLogicDependencies["displayContext"];
  viewMode?: ResultCardViewMode;
  selectionMode?: ResultCardSelectionModeSource;
  isMultiSelected?: boolean;
  hasFocusedResult?: boolean;
  index?: number;
  disableActions?: boolean;
  suppressActionControls?: boolean;
  selectOnlyInteractions?: boolean;
  dashboardViewType?: DashboardViewType;
  uploadState?: SearchResultEntity["pendingImageUpload"];
  shrinkMeasurementKey: string;
  shrinkMode?: ResultCardShrinkMode;
  collapsedTextLines?: number;
  preserveTagsWhenShrunk?: boolean;
  annotationHydrationState?: ResultCardAnnotationHydrationState;
  widthMeasurementKey?: number;
  heightMeasurementKey?: string;
  fixedCollapsedHeight?: number;
  forceShrinkable?: boolean;
  maxExpandedHeight?: string;
  onFrameElementChange?: (element: HTMLDivElement | null) => void;
  onResultCardHeightMayChange?: ResultCardHeightChangeHandler;
  disableClickToExpand?: boolean;
  forceExpanded?: boolean;
  footerHeader?: ReactNode;
  footerActions?: ReactNode;
  stickyMetadataFooter?: boolean;
  footerOverride?: ReactNode;
  forceOverlayMetadataFooter?: boolean;
  shouldRenderDatePillInMetadataFooterForList?: boolean;
  wrapListContentColumn?: boolean;
  usesNestedRowMediaSlots?: boolean;
  customActionItems?: ReactNode;
  customMobileActionItems?: ReactNode;
  isSharedSearchMode?: boolean;
  contentHeader?: ReactNode;
  suppressAnnotationAuthorHeader?: boolean;
  hideMetadataFooter?: boolean;
  alignContentToStart?: boolean;
  useOverlayCollapseControl?: boolean;
  disableExpandControls?: boolean;
  gateQuotedTweetExpansion?: boolean;
  reserveFixedCollapsedHeight?: boolean;
  isAnnotationEditing?: boolean;
  frameless?: boolean;
  annotationPreviewShrinkMetadata?: {
    isShrinkable: boolean;
  };
  /** The text body's layout, so the shrink state is known before the first render. */
  pretextTextBody?: ResultCardTextBodyLayout | null;
  /** The shrink state, when its parent knows it before the first render. */
  precalculatedShrinkable?: boolean;
  providedContext?: ExtUIContextType;
  useExplicitDataOnly?: boolean;
};
export type ResultCardResolvedProps = ResultCardProps & {
  providedContext?: ExtUIContextType;
};
export type ResultCardNotesAction = {
  entityType: SearchResultEntity["type"];
  isPrivate: boolean;
  isUnsaved: boolean;
};
