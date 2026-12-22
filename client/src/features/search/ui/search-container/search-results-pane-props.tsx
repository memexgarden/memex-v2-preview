import type {
  ResultCardActions,
  ResultCardDataProps,
  SearchResultPreviewMode,
} from "../result-cards";
import {
  SearchLogic,
  SearchResultEntity,
  type SearchResultsGridLayout,
} from "./logic";
import {
  SearchLogicDependencies,
  type SearchLogicState,
  type SearchResultGridNavigationItem,
} from "./search-logic-types";
import { SearchComponentInnerViewLogic } from "./search-component-inner-view-logic";
import type {
  SearchContentEntitySet,
  SearchResultCardOverrides,
  SearchResultsListItem,
  SearchResultsNavigationScrollRequest,
} from "./search-result-types";
import { SearchSelectionController } from "./selection-controller";
import type { TwitterClaimDashboardNotice } from "@/features/auth/utils/twitter-claim-mismatch-notice";
import type { DashboardViewType } from "@/features/dashboard/utils/get-dashboard-view-state";
import type { ContentScriptGlobalUILogic } from "@/features/global-ui-state/ui/content-script-logic";
import type { ExtUIContextType } from "@/ui-scripts/types";
import type { TwitterProfileContentEntity } from "@app/common/features/page-interactions/types";
import type { ReactNode, RefObject } from "react";

export type SearchResultsPaneProps = {
  services: ExtUIContextType["services"];
  bgModules: ExtUIContextType["bgModules"];
  globalLogic: ExtUIContextType<ContentScriptGlobalUILogic>["globalLogic"];
  searchLogic: SearchLogic;
  events: ExtUIContextType["events"];
  savingContentEntityIds?: Record<string, true>;
  currentUserId?: string;
  searchResultReferencesByContentEntityId: NonNullable<
    ResultCardDataProps["referencesByContentEntityId"]
  >;
  deviceInfo: NonNullable<ResultCardDataProps["deviceInfo"]>;
  searchResultDateFormat: ResultCardDataProps["searchResultDateFormat"];
  hasShadowRoot: boolean;
  shadowRoot?: ShadowRoot;
  selectionController: SearchSelectionController;
  allResults: SearchResultsListItem[];
  resultsViewMode: SearchLogicState["viewMode"];
  gridLayout: SearchResultsGridLayout;
  actualNumColumns: number;
  selectedIndex?: number;
  hasFocusedResult: boolean;
  snippets: SearchLogicState["snippets"];
  sharedAssetUserId?: string;
  isOverlaySelect: boolean;
  isSharedSearchMode: boolean;
  resultPreviewMode: SearchResultPreviewMode;
  selectedReferenceMode: "chunk" | "summary";
  isReferenceModeLoading: boolean;
  selectOnlyResultInteractions?: boolean;
  displayContext?: SearchLogicDependencies["displayContext"];
  resultCardEditorContext?: "notes" | "search-results";
  resultsListGapPx?: number;
  fullWidthSingleColumnCards?: boolean;
  disableResultCardActions?: boolean;
  dashboardCardViewType?: DashboardViewType;
  overrideChatThreadClick?: boolean;
  currentContentEntityId?: string;
  suppressedAnnotationReferenceEntityIds?: string[];
  isMobilePhoneDashboard: boolean;
  isPhoneDashboardPreview: boolean;
  isMobileOverlaySelect: boolean;
  isUnifiedSurface?: boolean;
  useExternalInnerColumn?: boolean;
  contentEntitySetUpdateMode?: SearchContentEntitySet["updateMode"];
  loadState: SearchLogicState["loadState"];
  loadMoreState: SearchLogicState["loadMoreState"];
  errorMessage?: string | null;
  searchQualityWarning: SearchLogicState["searchQualityWarning"];
  searchPaginationWarning: SearchLogicState["searchPaginationWarning"];
  onSetUpAiSearch: () => void;
  query: string;
  filteredResultsCount: number;
  canLoadMore: boolean;
  isSelectionViewActive: boolean;
  hideEndOfResultsFooter?: boolean;
  twitterClaimDashboardNotice: TwitterClaimDashboardNotice | null;
  previewTwitterProfile?: TwitterProfileContentEntity | null;
  isClaimingTwitterAccount: boolean;
  loadMoreSentinelRef: RefObject<HTMLDivElement | null>;
  resultCardActions: ResultCardActions;
  addContentEntitiesToCache: NonNullable<
    ResultCardDataProps["addContentEntitiesToCache"]
  >;
  openVideoMiniPlayer: NonNullable<ResultCardDataProps["openVideoMiniPlayer"]>;
  emitEvent: NonNullable<ResultCardDataProps["emitEvent"]>;
  onRequestModeChange?: ResultCardDataProps["onRequestModeChange"];
  onClaimTwitterAccount: () => void;
  onDeleteEntity: (entityId: string) => void;
  onSelectEntity: (entity: SearchResultEntity) => void;
  getResultLinkUrl?: (entity: SearchResultEntity) => string | null;
  onFocusResultIndex: (index: number) => void;
  onClearFocusedResultSelection: () => void;
  onVisibleResultIdsChange: (visibleResultIds: string[]) => void;
  onGridNavigationItemsChange: (
    gridNavigationItems: SearchResultGridNavigationItem[],
  ) => void;
  onReferenceModeChange: (value: "chunk" | "summary") => void;
  onDismissTwitterClaimDashboardNotice: () => void;
  onOpenPromoLearnMore: () => void;
  getResultCardOverrides?: (
    entity: SearchResultEntity,
  ) => SearchResultCardOverrides | undefined;
  isResultEntityEditable?: (entity: SearchResultEntity) => boolean;
  initialEditContentEntityId?: string;
  initialEditRequestKey?: string | number;
  forceExpandedContentEntityIds?: string[];
  maxExpandedResultCardHeight?: string;
  maxMountedVirtualResultItems?: number;
  renderResultsHeader?: () => ReactNode;
  renderInitialEmptyState?: () => ReactNode;
  renderLoadingState?: () => ReactNode;
  scrollContainerRef: RefObject<HTMLDivElement | null>;
  scrollHost: SearchComponentInnerViewLogic["scrollHost"];
  navigationScrollRequest: SearchResultsNavigationScrollRequest | null;
  onRegisterAnnotationEnterEdit?: (
    resultId: string,
    handler: () => void,
  ) => () => void;
  onRegisterAnnotationEditing?: (resultId: string) => () => void;
};
