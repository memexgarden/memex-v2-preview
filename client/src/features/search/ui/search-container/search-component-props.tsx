import type { ResultCardDataProps } from "../result-cards";
import type { DashboardContentScope } from "./filter-sidebar-model";
import { SearchResultEntity } from "./logic";
import {
  SearchLogicDependencies,
  type SearchLogicGlobalStateDependencies,
} from "./search-logic-types";
import type {
  SearchContentEntitySet,
  SearchResultCardOverrides,
} from "./search-result-types";
import type { TwitterClaimDashboardNotice } from "@/features/auth/utils/twitter-claim-mismatch-notice";
import type {
  DashboardFilterSidebarStateCache,
  DashboardSearchStateCache,
} from "@/features/dashboard/state-cache";
import type {
  DashboardOrientation,
  DashboardViewType,
} from "@/features/dashboard/utils/get-dashboard-view-state";
import type { ContentScriptGlobalUILogic } from "@/features/global-ui-state/ui/content-script-logic";
import type {
  NotesListSourceContext,
  NotesSidebarSection,
} from "@/features/notes-list/types";
import type { RenderUnifiedSurface } from "@/features/shared-composer/ui/unified-ask-search-surface-frame";
import type { ViewsRouteOpenRequest } from "@/features/views/types";
import type { ExtUIContextType } from "@/ui-scripts/types";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type { GetSharedSearchScopeOutput } from "@app/common/features/sharing/types";
import type {
  ViewEntity,
  ViewListItem,
} from "@app/common/features/views/types";
import type { ReactNode } from "react";

interface SearchModeChangeRequest {
  nextMode: "ask" | "search";
  query: string;
}
export interface SearchComponentProps extends Omit<
  SearchLogicDependencies,
  keyof ExtUIContextType
> {
  mobileSearchPlaceholder?: string;
  hideEndOfResultsFooter?: boolean;
  dashboardOrientation?: DashboardOrientation;
  dashboardViewType?: DashboardViewType;
  onSearchResultsScrollTopChange?: (scrollTop: number) => void;
  onSearchResultsScrolledChange?: (isScrolled: boolean) => void;
  filterPosition?: "left" | "right";
  showAIChatToggle?: boolean;
  isAIChatOpen?: boolean;
  isMobileDashboardPreview?: boolean;
  /** The dashboard's search toolbar is docked at the bottom, so its popovers open upward and the results clear it. */
  isDashboardToolbarAtBottom?: boolean;
  onAIChatToggle?: () => void;
  isUnifiedSurface?: boolean;
  isSurfaceActive?: boolean;
  autoFocusSearchInput?: boolean;
  useExternalInnerColumn?: boolean;
  persistDashboardViewMode?: boolean;
  persistDashboardResultViewMode?: boolean;
  persistDashboardSearchQuery?: boolean;
  onRequestModeChange?: (request: SearchModeChangeRequest) => void;
  onOpenViewsEditor?: (request: ViewsRouteOpenRequest) => void;
  onOpenAsk?: (query: string) => void;
  onAddViewToAIChat?: (view: ViewListItem) => void;
  externalViewFilterSeed?: {
    id: number;
    view: ViewEntity;
  } | null;
  externalLibrarySourceSeed?: {
    id: number;
  } | null;
  externalSearchResetSeed?: {
    id: number;
  } | null;
  initialSelectedDashboardViewId?: string;
  defaultSearchContentScope?: "page";
  pageScopeContentEntityId?: string;
  isDirectViewRoute?: boolean;
  initialDashboardSearchState?: DashboardSearchStateCache;
  initialDashboardFilterSidebarState?: DashboardFilterSidebarStateCache;
  focusSearchInputRequestKey?: string | number;
  externalUnifiedComposerHost?: HTMLElement | null;
  renderUnifiedSurface?: RenderUnifiedSurface;
  externalFilterSidebarHost?: HTMLElement | null;
  /** The mobile top bar slot that holds the failed saves and sort buttons. */
  externalTopBarActionsHost?: HTMLElement | null;
  /** On the mobile top bar, the place beside the add button; it takes the selected count. */
  externalTopBarLeadingHost?: HTMLElement | null;
  renderUnifiedComposerExternally?: boolean;
  isUnifiedComposerActive?: boolean;
  renderNotesInline?: boolean;
  resultCardEditorContext?: "notes" | "search-results";
  disableResultsScroll?: boolean;
  overrideChatThreadClick?: boolean;
  currentContentEntityId?: string;
  suppressedAnnotationReferenceEntityIds?: string[];
  sharedSearchScope?: GetSharedSearchScopeOutput;
  sharedSearchToken?: string;
  contentEntitySet?: SearchContentEntitySet;
  composerSlot?: ReactNode;
  hideSearchChrome?: boolean;
  hideFilterSidebarControls?: boolean;
  hideFilterToggleButton?: boolean;
  getResultCardOverrides?: (
    entity: SearchResultEntity,
  ) => SearchResultCardOverrides | undefined;
  isResultEntityEditable?: (entity: SearchResultEntity) => boolean;
  onDeleteResultEntity?: (entityId: string) => void;
  onOpenNotes?: (
    contentEntityId: string,
    sourceContext?: NotesListSourceContext,
    initialSidebarSection?: NotesSidebarSection,
  ) => void;
  initialEditContentEntityId?: string;
  initialEditRequestKey?: string | number;
  forceExpandedContentEntityIds?: string[];
  maxExpandedResultCardHeight?: string;
  selectOnlyResultInteractions?: boolean;
  forceSingleColumnCards?: boolean;
  fullWidthSingleColumnCards?: boolean;
  disableResultCardActions?: boolean;
  resultsListGapPx?: number;
  maxMountedVirtualResultItems?: number;
  renderResultsHeader?: () => ReactNode;
  renderInitialEmptyState?: (
    selectedContentScope: DashboardContentScope,
    hasSearchScope: boolean,
  ) => ReactNode;
  renderLoadingState?: () => ReactNode;
}
type SearchComponentRuntimeProps = Pick<
  ExtUIContextType<ContentScriptGlobalUILogic>,
  | "bgModules"
  | "events"
  | "globalLogic"
  | "services"
  | "shadowRoot"
  | "uiCapabilities"
> & {
  currentUserId?: string;
  deviceInfo: ExtUIContextType["globalState"]["deviceInfo"];
  isMobile: boolean;
  searchResultDateFormat: ResultCardDataProps["searchResultDateFormat"];
  twitterClaimDashboardNotice: TwitterClaimDashboardNotice | null;
  twitterBotDashboardViewer: NonNullable<
    SearchLogicDependencies["twitterBotDashboardViewer"]
  >;
  hasAuthSession: SearchLogicGlobalStateDependencies["hasAuthSession"];
  visitedSharedLinks: SearchLogicGlobalStateDependencies["visitedSharedLinks"];
  globalViews: ViewListItem[];
  globalViewsLoadState: TaskState;
  canShareViews: boolean;
  canUseNamedEntityIndexing: boolean;
};
export type SearchComponentInnerProps = SearchComponentProps &
  SearchComponentRuntimeProps;
