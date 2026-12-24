import type {
  SearchLogicDependencies,
  SearchLogicState,
} from "../ui/search-container/search-logic-types";
import type { DashboardSearchStateCache } from "@/features/dashboard/types";
import {
  getInitialSharedSearchState,
  getSharedLockState,
} from "./search-shared-definition";
import {
  getRelativeSearchFilterTimeRange,
  getDashboardViewFilterScope,
} from "../ui/search-container/filter-sidebar-model";
import { DEFAULT_TAG_FILTER_MATCH_MODE } from "../ui/search-container/tag-filter-match-mode";
import { getInitialExcludedContentTypes } from "./search-initial-filter-state";
import { getInitialScopedContentEntitySetState } from "./scoped-content-entity-set-cache";
import { DEFAULT_SEARCH_RELEVANCE_THRESHOLD } from "@/features/search/utils/stream-search-request";
import { parsePersistedGridColumnCount } from "../ui/search-container/grid-layout";

export function getInitialDashboardSearchState(
  input: SearchLogicDependencies,
): DashboardSearchStateCache | null {
  if (input.displayContext !== "dashboard" || input.sharedSearchScope != null) {
    return null;
  }

  return input.initialDashboardSearchState ?? null;
}

export function getInitialSelectedDashboardViewId(
  input: SearchLogicDependencies,
): string | undefined {
  if (input.initialDashboardSourceFilter?.type === "view") {
    return input.initialDashboardSourceFilter.view.id;
  }

  if (
    input.defaultSearchContentScope === "page" &&
    input.initialSelectedDashboardViewId == null &&
    (input.pageScopeContentEntityId?.trim().length ?? 0) > 0
  ) {
    return undefined;
  }

  return (
    input.initialSelectedDashboardViewId ??
    getInitialDashboardSearchState(input)?.selectedViewId
  );
}

export function createInitialSearchState(
  input: SearchLogicDependencies,
): SearchLogicState {
  const sharedState = getInitialSharedSearchState(input);
  const dashboardSearchState = getInitialDashboardSearchState(input);
  const initialDashboardSourceFilter = input.initialDashboardSourceFilter;
  const initialQuery = sharedState?.query ?? dashboardSearchState?.query ?? "";
  const initialRelativeTimeRange = sharedState
    ? "all-time"
    : (dashboardSearchState?.filters.relativeTimeRange ?? "all-time");
  const resolvedInitialRelativeTimeRange = getRelativeSearchFilterTimeRange(
    initialRelativeTimeRange,
  );
  const initialStartDate =
    sharedState?.startDate ??
    (initialRelativeTimeRange === "all-time"
      ? dashboardSearchState?.filters.startDate
      : resolvedInitialRelativeTimeRange.start);
  const initialEndDate =
    sharedState?.endDate ??
    (initialRelativeTimeRange === "all-time"
      ? dashboardSearchState?.filters.endDate
      : resolvedInitialRelativeTimeRange.end);
  const initialContentTypes =
    sharedState?.contentTypes ??
    dashboardSearchState?.filters.contentTypes ??
    [];
  const initialSelectedTagIds =
    sharedState?.selectedTagIds ??
    dashboardSearchState?.filters.selectedTagIds ??
    [];
  const initialTagFilterMode =
    sharedState?.tagFilterMode ??
    dashboardSearchState?.filters.tagFilterMode ??
    DEFAULT_TAG_FILTER_MATCH_MODE;
  const initialSortBy = sharedState?.sortBy;
  const initialSearchMode = sharedState
    ? "lexical"
    : (dashboardSearchState?.searchMode ?? "lexical");
  const initialViewMode =
    dashboardSearchState?.viewMode ??
    (input.displayContext === "dashboard" ? "grid" : "list");
  const initialExcludedContentTypes = getInitialExcludedContentTypes({
    sharedState,
    dashboardSearchState,
    initialContentTypes,
    useDefaultDashboardExclusions:
      input.displayContext === "dashboard" && input.contentEntitySet == null,
  });
  const initialSelectedDashboardViewId =
    getInitialSelectedDashboardViewId(input);
  const initialScopedState = getInitialScopedContentEntitySetState(input, {
    query: initialQuery,
    contentTypes: initialContentTypes,
    excludedContentTypes: initialExcludedContentTypes,
    selectedTagIds: initialSelectedTagIds,
    tagFilterMode: initialTagFilterMode,
    startDate: initialStartDate,
    endDate: initialEndDate,
    sortBy: initialSortBy,
  });
  const shouldStartWithScopedContentEntitySetPending =
    input.contentEntitySetLoadState === "running" ||
    (initialQuery.trim().length === 0 &&
      (input.contentEntitySet?.ids.length ?? 0) > 0 &&
      initialScopedState == null);

  return {
    query: initialQuery,
    draftQuery: initialQuery,
    hasComposerHostConnection: false,
    dashboardMobileSearchState: "vanilla",
    searchMode: initialSearchMode,
    activeSearchSessionId: undefined,
    activeSearchNextOffset: undefined,
    resultsScrollResetSearchId: 0,
    hasPaintedFirstResults: false,
    searchDepthMode: "thorough",
    filteredResults: shouldStartWithScopedContentEntitySetPending
      ? []
      : (initialScopedState?.filteredResults ?? []),
    visibleResultIds: [],
    snippets: shouldStartWithScopedContentEntitySetPending
      ? {}
      : (initialScopedState?.snippets ?? {}),
    loadState: shouldStartWithScopedContentEntitySetPending
      ? "running"
      : (initialScopedState?.loadState ?? "pristine"),
    errorMessage: null,
    goodMatchResultIds: undefined,
    searchQualityWarning: undefined,
    searchPaginationWarning: undefined,
    initLoadState: "pristine",
    initLoadError: null,
    loadMoreState: "pristine",
    canLoadMore: shouldStartWithScopedContentEntitySetPending
      ? false
      : (initialScopedState?.canLoadMore ?? false),
    selectedIndex: undefined,
    isVectorSearchRequired: false,
    relevanceThreshold: DEFAULT_SEARCH_RELEVANCE_THRESHOLD,
    startDate: initialStartDate,
    endDate: initialEndDate,
    relativeTimeRange: initialRelativeTimeRange,
    contentTypes: initialContentTypes,
    excludedContentTypes: initialExcludedContentTypes,
    selectedTagIds: initialSelectedTagIds,
    selectedNamedEntityIds: [],
    selectedDomains: [],
    domainFilterQuery: "",
    domainFilterOptions: [],
    domainFilterHasMore: false,
    domainFiltersLoadState: input.sharedSearchScope ? "success" : "pristine",
    domainFiltersLoadError: null,
    namedEntityFilterQuery: "",
    namedEntityFilterOptions: [],
    namedEntityFilterHasMore: false,
    namedEntityFilterCursor: undefined,
    loadMoreNamedEntityFiltersState: "pristine",
    loadMoreNamedEntityFiltersError: null,
    tagFilterMode: initialTagFilterMode,
    sortBy: initialSortBy,
    selectedContentIds: [],
    lastClickedIndex: undefined,
    isSelectionViewActive: false,
    viewMode: initialViewMode,
    gridNavigationItems: [],
    notesContentViewStack: [],
    initialNotesSidebarSection: undefined,
    notesSourceContextByContentEntityId: {},
    isMultiSelectActionMenuOpen: false,
    isMultiSelectTagPickerOpen: false,
    isFiltersOpen: false,
    dashboardFilterSidebarMode:
      input.initialDashboardFilterSidebarState?.mode ?? "locked",
    failedUrlInboxEntries: [],
    deletingFailedUrlInboxEntryIds: [],
    isFailedUrlInboxPopoverOpen: false,
    annotationHydrationState: shouldStartWithScopedContentEntitySetPending
      ? "idle"
      : (initialScopedState?.annotationHydrationState ?? "idle"),
    searchResultNotePresenceByContentEntityId: {},
    browsePendingTagNamesByContentEntityId: {},
    browseReferenceStateByContentEntityId: {},
    searchResultReferencesByContentEntityId:
      shouldStartWithScopedContentEntitySetPending
        ? {}
        : (initialScopedState?.searchResultReferencesByContentEntityId ?? {}),
    isShareModalOpen: false,
    isExternalAgentConnectionGateOpen: false,
    externalAgentConnectionGateProvider: null,
    isExternalAgentConnectionGateSubscriptionConnected: false,
    shareCreationState: "pristine",
    shareUrl: undefined,
    shareCreationError: null,
    sharedLinks: [],
    sharedLinksLoadState: "success",
    sharedLinksLoadError: null,
    deletingSharedResourceId: null,
    shareTitle: "",
    shareDescription: "",
    visitedSharedLinks: input.globalState.visitedSharedLinks ?? [],
    visitedSharedLinksLoadState: "success",
    visitedSharedLinksLoadError: null,
    pendingVisitedSharedResourceId: null,
    deletingVisitedSharedResourceId: null,
    editingVisitedSharedResourceId: null,
    visitedLinkAliasDraft: "",
    savingVisitedSharedResourceId: null,
    claimTwitterAccountState: "pristine",
    claimTwitterAccountError: null,
    ...getSharedLockState(input),
    availableViews: input.globalLogic.plugins.views.state.views ?? [],
    selectedViewId: initialSelectedDashboardViewId,
    selectedContentScope:
      initialDashboardSourceFilter?.type === "view"
        ? "views"
        : input.defaultSearchContentScope === "page" &&
            initialSelectedDashboardViewId == null &&
            (input.pageScopeContentEntityId?.trim().length ?? 0) > 0
          ? "page"
          : (dashboardSearchState?.contentScope ?? "library"),
    selectedViewScope:
      initialDashboardSourceFilter?.type === "view"
        ? getDashboardViewFilterScope(initialDashboardSourceFilter.view)
        : undefined,
    viewTimeRangeErrorMessage: null,
    selectedReferenceMode: "chunk",
    selectSummaryState: "pristine",
    selectSummaryError: null,
    selectSummaryErrorEntityId: null,
    selectSummaryErrorCount: 0,
    copySelectedResultsState: "pristine",
    copySelectedResultsError: null,
    composerConnectionState: "pristine",
    composerConnectionError: null,
    failedUrlInboxLoadState: "pristine",
    failedUrlInboxLoadError: null,
    urlImportAnnouncement: "",
    readMobileShareState: "pristine",
    readMobileShareError: null,
    removeMobileShareState: "pristine",
    removeMobileShareError: null,
    annotateResultState: "pristine",
    annotateResultError: null,
    resultPreviewMode: "original-content",
    containerWidth:
      typeof input.initialContainerWidth === "number" &&
      Number.isFinite(input.initialContainerWidth) &&
      input.initialContainerWidth >= 0
        ? input.initialContainerWidth
        : 800,
    gridMaxColumnCount: parsePersistedGridColumnCount(
      dashboardSearchState?.gridMaxColumnCount,
    ),
    dragSelection: undefined,
  };
}
