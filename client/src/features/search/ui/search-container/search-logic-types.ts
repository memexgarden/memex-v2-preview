import type { ViewExpression } from "@app/common/features/views/types";
import type { SearchResultEntity } from "../../types";
import type { TaskState } from "@app/common/features/core/logic/logic";
import type { SearchContentMeta } from "@app/common/features/cloud-functions/services/types";
import type {
  SearchFilterRelativeTimeRange,
  DashboardContentScope,
  DashboardViewFilterScope,
  FilterSectionKey,
} from "./filter-sidebar-model";
import type {
  ContentType,
  FailedUrlInboxEntry,
  SearchResultNotePresenceByContentEntityId,
  ContentReferences,
  ContentEntity,
} from "@app/common/features/page-interactions/types";
import type {
  NamedEntityFilterOption,
  NamedEntityFilterCursor,
} from "@app/common/features/named-entities/types";
import type { TagFilterMatchMode } from "./tag-filter-match-mode";
import type {
  NotesSidebarSection,
  NotesListSourceContext,
} from "@/features/notes-list/types";
import type { AgentPluginId } from "@/features/external-agent-handoff/ui/agent-plugin-setup/logic";
import type {
  SharedSearchLinkListItem,
  VisitedSharedLinkListItem,
  SharedSearchScopeDefinition,
  GetSharedSearchScopeOutput,
} from "@app/common/features/sharing/types";
import type {
  ViewListItem,
  ViewEntity,
} from "@app/common/features/views/types";
import type { SearchFilterFoldingState } from "./filter-folding-logic";
import type { ExtUIContextType } from "@/ui-scripts/types";
import type { ResolvedDashboardFilterSidebarMode } from "../search-filter-sidebar/search-filter-sidebar-types";
import type {
  DashboardOrientation,
  DashboardViewType,
} from "@/features/dashboard/utils/get-dashboard-view-state";
import type { TwitterBotDashboardViewerState } from "@/features/twitter-bot/utils/dashboard-viewer";
import type { SearchSelectionController } from "./selection-controller";
import type {
  DashboardSearchStateCache,
  DashboardFilterSidebarStateCache,
} from "@/features/dashboard/state-cache";

export type KeyboardEventLike = Pick<
  KeyboardEvent,
  "key" | "preventDefault" | "stopPropagation"
> &
  Partial<
    Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "shiftKey" | "timeStamp">
  >;

export type InitialSharedSearchState = Pick<
  SearchLogicState,
  | "query"
  | "startDate"
  | "endDate"
  | "contentTypes"
  | "excludedContentTypes"
  | "selectedTagIds"
  | "tagFilterMode"
  | "sortBy"
>;

export type SearchSnippet = string | { text: string; offset: number };

export interface ResultUIState {
  hoveringTagId?: string | null;
  isTagPickerOpen?: boolean;
  isImageLoading?: boolean;
}

export interface SearchLogicEvents {
  type: "stateChanged";
  state: SearchLogicState;
}

export interface SearchLogicState {
  query: string;
  draftQuery: string;
  hasComposerHostConnection: boolean;
  dashboardMobileSearchState: "vanilla" | "expanded" | "collapsed";
  searchMode: "lexical" | "hybrid";
  activeSearchSessionId?: string;
  activeSearchNextOffset?: number;
  /** Id of the latest new (non-pagination) search that rendered results; the view scrolls to the top when it changes. */
  resultsScrollResetSearchId: number;
  /** The results pane painted the outcome of its first search. The search input takes focus after that paint, as focusing recalculates styles. */
  hasPaintedFirstResults: boolean;
  searchDepthMode: "fast" | "thorough";
  filteredResults: SearchResultEntity[];
  visibleResultIds: string[];
  snippets: Record<string, SearchSnippet[]>;
  selectedIndex?: number;
  loadState: TaskState;
  errorMessage: string | null;
  searchQualityWarning?: SearchContentMeta["searchQualityWarning"];
  searchPaginationWarning?: SearchContentMeta["searchPaginationWarning"];
  initLoadState: TaskState;
  initLoadError: string | null;
  loadMoreState: TaskState;
  canLoadMore: boolean;
  isVectorSearchRequired: boolean;
  relevanceThreshold: number;
  startDate?: number;
  endDate?: number;
  relativeTimeRange: SearchFilterRelativeTimeRange;
  contentTypes: ContentType[];
  excludedContentTypes: ContentType[];
  selectedTagIds: string[];
  selectedNamedEntityIds: string[];
  selectedDomains: string[];
  domainFilterQuery: string;
  domainFilterOptions: string[];
  domainFilterHasMore: boolean;
  domainFiltersLoadState: TaskState;
  domainFiltersLoadError: string | null;
  namedEntityFilterQuery: string;
  namedEntityFilterOptions: NamedEntityFilterOption[];
  namedEntityFilterHasMore: boolean;
  namedEntityFilterCursor?: NamedEntityFilterCursor;
  loadMoreNamedEntityFiltersState: TaskState;
  loadMoreNamedEntityFiltersError: string | null;
  tagFilterMode: TagFilterMatchMode;
  sortBy?: "date-asc" | "date-desc";
  selectedContentIds: string[];
  lastClickedIndex?: number;
  isSelectionViewActive: boolean;
  viewMode: "list" | "grid";
  gridNavigationItems: SearchResultGridNavigationItem[];
  notesContentViewId?: string;
  notesContentViewStack: string[];
  initialNotesSidebarSection?: NotesSidebarSection;
  notesSourceContextByContentEntityId: Record<string, NotesListSourceContext>;
  isMultiSelectActionMenuOpen: boolean;
  isMultiSelectTagPickerOpen: boolean;
  isFiltersOpen: boolean;
  dashboardFilterSidebarMode: DashboardFilterSidebarMode;
  failedUrlInboxEntries: FailedUrlInboxEntry[];
  deletingFailedUrlInboxEntryIds: string[];
  isFailedUrlInboxPopoverOpen: boolean;
  annotationHydrationState: "idle" | "running" | "success" | "partial-error";
  searchResultNotePresenceByContentEntityId: SearchResultNotePresenceByContentEntityId;
  browsePendingTagNamesByContentEntityId: Record<string, true>;
  browseReferenceStateByContentEntityId: Record<
    string,
    "running" | "partial-error"
  >;
  searchResultReferencesByContentEntityId: NonNullable<
    ContentReferences["referencesByContentEntityId"]
  >;
  isShareModalOpen: boolean;
  isExternalAgentConnectionGateOpen: boolean;
  externalAgentConnectionGateProvider: AgentPluginId | null;
  isExternalAgentConnectionGateSubscriptionConnected: boolean;
  shareCreationState: TaskState;
  shareUrl?: string;
  shareCreationError: string | null;
  sharedLinks: SharedSearchLinkListItem[];
  sharedLinksLoadState: TaskState;
  sharedLinksLoadError: string | null;
  deletingSharedResourceId: string | null;
  shareTitle: string;
  shareDescription: string;
  visitedSharedLinks: VisitedSharedLinkListItem[];
  visitedSharedLinksLoadState: TaskState;
  visitedSharedLinksLoadError: string | null;
  pendingVisitedSharedResourceId: string | null;
  deletingVisitedSharedResourceId: string | null;
  editingVisitedSharedResourceId: string | null;
  visitedLinkAliasDraft: string;
  savingVisitedSharedResourceId: string | null;
  claimTwitterAccountState: TaskState;
  claimTwitterAccountError: string | null;
  isSharedContentTypesLocked: boolean;
  isSharedEndDateLocked: boolean;
  isSharedQueryLocked: boolean;
  isSharedSortLocked: boolean;
  isSharedStartDateLocked: boolean;
  isSharedTagsLocked: boolean;
  availableViews: ViewListItem[];
  selectedViewId?: string;
  selectedContentScope: DashboardContentScope;
  selectedViewScope?: DashboardViewFilterScope;
  viewTimeRangeErrorMessage: string | null;
  selectedReferenceMode: "chunk" | "summary";
  selectSummaryState: TaskState;
  selectSummaryError: string | null;
  copySelectedResultsState: TaskState;
  copySelectedResultsError: string | null;
  composerConnectionState: TaskState;
  composerConnectionError: string | null;
  failedUrlInboxLoadState: TaskState;
  failedUrlInboxLoadError: string | null;
  urlImportAnnouncement: string;
  readMobileShareState: TaskState;
  readMobileShareError: string | null;
  removeMobileShareState: TaskState;
  removeMobileShareError: string | null;
  annotateResultState: TaskState;
  annotateResultError: string | null;
  resultPreviewMode: "chunks" | "original-content";
  containerWidth: number;
  gridMaxColumnCount: number | null;
  dragSelection?: {
    start: { x: number; y: number };
    current: { x: number; y: number };
    mode: "append" | "replace" | "remove";
    initialSelectedIds: string[];
  };
}

export type SearchResultGridNavigationItem = {
  resultId: string;
  navigationIndex: number;
  virtualIndex: number;
  lane: number;
  start: number;
  end: number;
  center: number;
};

type SearchFilterStateUpdates = Partial<
  Pick<
    SearchLogicState,
    | "query"
    | "draftQuery"
    | "selectedIndex"
    | "isVectorSearchRequired"
    | "relevanceThreshold"
    | "startDate"
    | "endDate"
    | "relativeTimeRange"
    | "contentTypes"
    | "excludedContentTypes"
    | "selectedTagIds"
    | "selectedNamedEntityIds"
    | "selectedDomains"
    | "domainFilterQuery"
    | "domainFilterOptions"
    | "domainFilterHasMore"
    | "domainFiltersLoadState"
    | "domainFiltersLoadError"
    | "namedEntityFilterQuery"
    | "namedEntityFilterOptions"
    | "namedEntityFilterHasMore"
    | "namedEntityFilterCursor"
    | "loadMoreNamedEntityFiltersState"
    | "loadMoreNamedEntityFiltersError"
    | "tagFilterMode"
    | "sortBy"
    | "selectedViewId"
    | "selectedContentScope"
    | "selectedViewScope"
    | "viewTimeRangeErrorMessage"
  >
>;

export type SearchFilterCommitStateUpdates = SearchFilterStateUpdates &
  Partial<
    Pick<SearchLogicState, "isFiltersOpen"> & {
      collapsedFilterGroups: SearchFilterFoldingState["collapsedGroups"];
      collapsedFilterSections: SearchFilterFoldingState["collapsedSections"];
    }
  >;

export type SearchFilterSearchMode = "deferred" | "debounced" | "none";

export type DashboardFilterSidebarMode = "locked" | "overlay";

export type SearchLogicGlobalStateDependencies = Pick<
  ExtUIContextType["globalState"],
  "hasAuthSession" | "visitedSharedLinks"
>;

export interface SearchNotesViewState {
  contentEntityId: string;
  title?: string;
  initialEditNoteId?: string;
  canNavigateBack?: boolean;
}

/** Requests, seeds and change callbacks a parent passes to the search component. */
export interface SearchLogicRequestInputs {
  initialSearchDefinition?: SharedSearchScopeDefinition;
  externalSearchDefinitionSeed?: {
    id: number;
    definition: SharedSearchScopeDefinition;
  } | null;
  onSearchDefinitionChange?: (definition: SharedSearchScopeDefinition) => void;
  onImportSharedImages?: (
    files: File[],
    expectedUserId?: string,
  ) => Promise<void>;
  dashboardViewportWidth?: number;
  onViewModeChange?: (viewMode: "list" | "grid") => void;
  externalQuerySeed?: {
    id: number;
    query: string;
  } | null;
  externalFilterSidebarHoverOpenRequestKey?: number;
  externalFilterSidebarToggleRequestKey?: number;
  controlledFilterSidebarState?: {
    isOpen: boolean;
    mode: ResolvedDashboardFilterSidebarMode;
    /** Width of the docked column; the results container shrinks by it when the column opens. */
    width?: number;
    onToggleOpen: () => void;
    onMouseLeave?: () => void;
  };
  onNotesViewStateChange?: (state: SearchNotesViewState | null) => void;
  externalHideNotesKey?: number;
}

/** Values the search component derives during render for the Logic. */
export interface SearchLogicRenderInputs {
  availableViews?: ViewListItem[];
  contentEntities?: Record<string, ContentEntity>;
}

export interface SearchLogicDependencies
  extends Omit<ExtUIContextType, "globalState">, SearchLogicRequestInputs {
  globalState: SearchLogicGlobalStateDependencies;
  onEscape?: () => void;
  onSelect?: (entity: SearchResultEntity) => void;
  onFiltersToggle?: (isOpen: boolean) => void;
  dashboardOrientation?: DashboardOrientation;
  dashboardViewType?: DashboardViewType;
  displayContext?: "overlay-select" | "dashboard" | "sidebar";
  hideSearchChrome?: boolean;
  editorInstanceId?: string;
  showReferenceSearchSyntheticResults?: boolean;
  showReferenceSearchCurrentPageResult?: boolean;
  initialQuery?: string;
  initialSelectedDashboardViewId?: string;
  defaultSearchContentScope?: "page";
  pageScopeContentEntityId?: string;
  isDirectViewRoute?: boolean;
  sharedSearchScope?: GetSharedSearchScopeOutput;
  sharedSearchToken?: string;
  position?: { x: number; y: number };
  twitterBotDashboardViewer?: TwitterBotDashboardViewerState;
  selectionController?: SearchSelectionController;
  isUnifiedSurface?: boolean;
  initialContainerWidth?: number;
  initialCollapsedFilterSections?: Record<FilterSectionKey, boolean>;
  initialDashboardSearchState?: DashboardSearchStateCache;
  initialDashboardFilterSidebarState?: DashboardFilterSidebarStateCache;
  persistDashboardViewMode?: boolean;
  persistDashboardResultViewMode?: boolean;
  persistDashboardSearchQuery?: boolean;
  onRequestModeChange?: (request: { nextMode: "ask"; query: string }) => void;
  onOpenNotes?: (
    contentEntityId: string,
    sourceContext?: NotesListSourceContext,
    initialSidebarSection?: NotesSidebarSection,
  ) => void;
  relatedContentTypes?: ContentType[];
  contentEntitySet?: {
    key?: string;
    ids: string[];
    updateMode?: "reload" | "patch";
  };
  contentEntitySetLoadState?: TaskState;
  contentEntitySetEntityReadinessKey?: string;
  initialDashboardSourceFilter?: {
    type: "view";
    view: ViewEntity;
  };
}

export type SearchQuerySubmissionResult = "submitted" | "imported-urls";

export type SearchLogicIdentityDependencies = Pick<
  SearchLogicDependencies,
  "services" | "bgModules" | "globalLogic"
>;

/** The global cache fields the result list reads. */
export type SearchResultsGlobalState = Pick<
  SearchLogicIdentityDependencies["globalLogic"]["state"],
  "pendingSearchEntries" | "currentContentEntity"
> & {
  contentEntities: Readonly<
    SearchLogicIdentityDependencies["globalLogic"]["state"]["contentEntities"]
  >;
};

export type SearchLogicProps = Omit<
  SearchLogicDependencies,
  keyof SearchLogicIdentityDependencies
> &
  SearchLogicRenderInputs;

/** The request of one streamed search. */
export type StreamedSearchRequest = {
  query?: string;
  libraryBrowseCursor?: string;
  siteDomains?: string[];
  searchSessionId?: string;
  reuseSearchSession?: boolean;
  debugSearchRetrieval?: boolean;
  enableRerank?: boolean;
  rerankWindow?: number;
  tag_ids?: string[];
  contentTypes?: ContentType[];
  namedEntityIds?: string[];
  contentEntityIds?: string[];
  viewIds?: string[];
  scopeExpression?: ViewExpression;
  includeUserLibrary?: boolean;
  searchMode?: SearchLogicState["searchMode"];
  sortBy?: "date-asc" | "date-desc";
  timeRange?: { start?: number; end?: number };
  relevanceThreshold?: number;
  includeChunkContext?: boolean;
  offset: number;
  limit: number;
};

/** How a streamed search applies its results. */
export type StreamedSearchOptions = {
  query: string;
  searchId: number;
  mode: "replace" | "append";
  persistForBoot?: boolean;
  performanceRequestId?: string | null;
};
