import type { SearchLogicCore } from "./search-logic-core";
import type { SearchLogicRuntime } from "./search-logic-runtime";
import type { SearchPerformanceTrigger } from "@app/common/features/search-performance/types";
import type { SearchResultSelection } from "./search-result-selection";
import type { SearchDashboardPersistence } from "./search-dashboard-persistence";
import type { SearchTopBar } from "./search-top-bar";
import type { SearchFilterOptions } from "./search-filter-options";
import { TIME_RANGE_SEARCH_DEBOUNCE_MS } from "./search-logic-constants";
import { waitForNextPaint } from "@/features/core/utils/wait-for-next-paint";
import type {
  SearchFilterCommitStateUpdates,
  SearchFilterSearchMode,
} from "./search-logic-types";
import {
  isPersistedDashboardContentScope,
  type SearchFilterRelativeTimeRange,
  getRelativeSearchFilterTimeRange,
} from "./filter-sidebar-model";
import { getInitialSharedSearchState } from "../../utils/search-shared-definition";
import { DEFAULT_SEARCH_RELEVANCE_THRESHOLD } from "@/features/search/utils/stream-search-request";
import { getDefaultDashboardExcludedContentTypes } from "../../utils/search-initial-filter-state";
import { DEFAULT_TAG_FILTER_MATCH_MODE } from "./tag-filter-match-mode";

/** What the filter updates read and change in the SearchLogic. */
export interface SearchFilterUpdatesContext extends Pick<
  SearchLogicCore,
  | "deps"
  | "events"
  | "getInputs"
  | "getSignal"
  | "getState"
  | "plugins"
  | "searchPerformance"
  | "setState"
> {
  readonly runtime: Pick<
    SearchLogicRuntime,
    | "hasUserChangedContentScope"
    | "lastNonPageContentScope"
    | "latestFilterSidebarSearchRequestId"
    | "latestNamedEntityFilterSearchRequestId"
    | "latestWebDomainFilterSearchRequestId"
    | "pendingNamedEntityFilterSearchTimeout"
    | "pendingTimeRangeSearchTimeout"
    | "pendingWebDomainFilterSearchTimeout"
  >;
  readonly clearSummarySelection: () => void;
  readonly loadContent: (options?: {
    reuseSearchSession?: boolean;
    performance?: SearchPerformanceTrigger;
  }) => Promise<void>;
  readonly selection: () => Pick<
    SearchResultSelection,
    "setSelectionViewActive"
  >;
  readonly persist: () => Pick<
    SearchDashboardPersistence,
    "persistDashboardFilterSidebarState" | "persistDashboardSearchState"
  >;
  readonly topBar: () => Pick<SearchTopBar, "setDashboardMobileSearchState">;
  readonly filterOptions: () => Pick<
    SearchFilterOptions,
    "loadWebDomainFilterOptions"
  >;
}

/** Applies filter changes to the state and runs the search for them, including the date range checks. */
export function createSearchFilterUpdates(ctx: SearchFilterUpdatesContext) {
  const scheduleTimeRangeSearch = () => {
    if (ctx.runtime.pendingTimeRangeSearchTimeout != null) {
      clearTimeout(ctx.runtime.pendingTimeRangeSearchTimeout);
    }

    ctx.runtime.pendingTimeRangeSearchTimeout = setTimeout(() => {
      ctx.runtime.pendingTimeRangeSearchTimeout = null;
      void runLatestFilterSidebarSearchAfterUiPaint(() =>
        ctx.loadContent({ reuseSearchSession: true }),
      );
    }, TIME_RANGE_SEARCH_DEBOUNCE_MS);
  };

  const waitForFilterSidebarUiPaint = async (): Promise<void> => {
    if (ctx.getSignal().aborted) {
      return;
    }

    await waitForNextPaint(ctx.getSignal());
  };

  const runLatestFilterSidebarSearchAfterUiPaint = async (
    runSearch: () => Promise<void>,
  ): Promise<void> => {
    const signal = ctx.getSignal();
    const requestId = ++ctx.runtime.latestFilterSidebarSearchRequestId;
    await waitForFilterSidebarUiPaint();

    if (
      signal.aborted ||
      requestId !== ctx.runtime.latestFilterSidebarSearchRequestId
    ) {
      return;
    }

    await runSearch();
  };

  const applySearchFilterStateUpdates = (
    updates: SearchFilterCommitStateUpdates,
    options: {
      resetSelectionView?: boolean;
    } = {},
  ): void => {
    ctx.clearSummarySelection();
    if (options.resetSelectionView === true) {
      ctx.selection().setSelectionViewActive(false);
    }

    if (updates.isFiltersOpen != null) {
      notifyFiltersOpenChange(updates.isFiltersOpen);
    }

    const { collapsedFilterGroups, collapsedFilterSections, ...stateUpdates } =
      updates;
    if (collapsedFilterGroups != null || collapsedFilterSections != null) {
      ctx.plugins.filterFolding.setFolding({
        ...(collapsedFilterGroups != null
          ? { collapsedGroups: collapsedFilterGroups }
          : {}),
        ...(collapsedFilterSections != null
          ? { collapsedSections: collapsedFilterSections }
          : {}),
      });
    }
    if (
      stateUpdates.selectedContentScope != null ||
      stateUpdates.selectedViewId != null
    ) {
      ctx.runtime.hasUserChangedContentScope = true;
    }
    if (
      stateUpdates.selectedContentScope != null &&
      isPersistedDashboardContentScope(stateUpdates.selectedContentScope)
    ) {
      ctx.runtime.lastNonPageContentScope = stateUpdates.selectedContentScope;
    }
    ctx.setState(stateUpdates);
    ctx.events.emitDetached({ type: "stateChanged", state: ctx.getState() });
    ctx.persist().persistDashboardSearchState();
    if (
      updates.isFiltersOpen != null ||
      collapsedFilterGroups != null ||
      collapsedFilterSections != null
    ) {
      ctx.persist().persistDashboardFilterSidebarState();
    }
  };

  const notifyFiltersOpenChange = (isFiltersOpen: boolean): void => {
    if (ctx.getState().isFiltersOpen === isFiltersOpen) {
      return;
    }

    ctx.getInputs().onFiltersToggle?.(isFiltersOpen);
  };

  const applySearchFilterUpdates = async (
    updates: SearchFilterCommitStateUpdates,
    options: {
      beforeSearch?: () => Promise<void>;
      resetSelectionView?: boolean;
      runSearch?: () => Promise<void>;
      searchMode?: SearchFilterSearchMode;
    } = {},
  ): Promise<void> => {
    const signal = ctx.getSignal();
    // Search-affecting filter controls should pass through this path so
    // the control state can paint before result-list work starts.
    applySearchFilterStateUpdates(updates, {
      resetSelectionView: options.resetSelectionView,
    });

    const searchMode = options.searchMode ?? "deferred";
    if (searchMode === "none") {
      return;
    }
    ctx.searchPerformance.noteFilterChange();

    if (options.beforeSearch != null) {
      await options.beforeSearch();
    }
    if (signal.aborted) {
      return;
    }

    if (searchMode === "debounced") {
      scheduleTimeRangeSearch();
      return;
    }

    await runLatestFilterSidebarSearchAfterUiPaint(
      options.runSearch ??
        (() => ctx.loadContent({ reuseSearchSession: true })),
    );
  };

  const isDateOutsideSelectedViewBounds = (params: {
    startDate?: number;
    endDate?: number;
  }): boolean => {
    const bounds = ctx.getState().selectedViewScope?.timeRange;
    if (!bounds) {
      return false;
    }

    return (
      (bounds.start != null &&
        params.startDate != null &&
        params.startDate < bounds.start) ||
      (bounds.end != null &&
        params.endDate != null &&
        params.endDate > bounds.end)
    );
  };

  const getViewTimeRangeErrorMessage = (): string => {
    return "Search timeframe is outside the selected view.";
  };

  const getInvalidTimeRangeErrorMessage = (): string => {
    return "From must be before Until.";
  };

  const setStartDate = async (startDate?: number) => {
    if (ctx.getState().isSharedStartDateLocked) {
      return;
    }
    const currentEndDate = ctx.getState().endDate;
    if (
      startDate != null &&
      currentEndDate != null &&
      startDate > currentEndDate
    ) {
      ctx.setState({
        startDate,
        relativeTimeRange: "all-time",
        viewTimeRangeErrorMessage: getInvalidTimeRangeErrorMessage(),
      });
      return;
    }
    if (
      isDateOutsideSelectedViewBounds({
        startDate,
        endDate: ctx.getState().endDate,
      })
    ) {
      ctx.setState({
        startDate,
        relativeTimeRange: "all-time",
        viewTimeRangeErrorMessage: getViewTimeRangeErrorMessage(),
      });
      return;
    }
    await applySearchFilterUpdates(
      {
        startDate,
        relativeTimeRange: "all-time",
        viewTimeRangeErrorMessage: null,
      },
      { searchMode: "debounced" },
    );
  };

  const setEndDate = async (endDate?: number) => {
    if (ctx.getState().isSharedEndDateLocked) {
      return;
    }
    const currentStartDate = ctx.getState().startDate;
    if (
      currentStartDate != null &&
      endDate != null &&
      endDate < currentStartDate
    ) {
      ctx.setState({
        endDate,
        relativeTimeRange: "all-time",
        viewTimeRangeErrorMessage: getInvalidTimeRangeErrorMessage(),
      });
      return;
    }
    if (
      isDateOutsideSelectedViewBounds({
        startDate: ctx.getState().startDate,
        endDate,
      })
    ) {
      ctx.setState({
        endDate,
        relativeTimeRange: "all-time",
        viewTimeRangeErrorMessage: getViewTimeRangeErrorMessage(),
      });
      return;
    }
    await applySearchFilterUpdates(
      {
        endDate,
        relativeTimeRange: "all-time",
        viewTimeRangeErrorMessage: null,
      },
      { searchMode: "debounced" },
    );
  };

  const setRelativeTimeRange = async (
    relativeTimeRange: SearchFilterRelativeTimeRange,
  ) => {
    if (
      ctx.getState().isSharedStartDateLocked ||
      ctx.getState().isSharedEndDateLocked
    ) {
      return;
    }

    const timeRange = getRelativeSearchFilterTimeRange(relativeTimeRange);
    if (
      isDateOutsideSelectedViewBounds({
        startDate: timeRange.start,
        endDate: timeRange.end,
      })
    ) {
      ctx.setState({
        startDate: timeRange.start,
        endDate: timeRange.end,
        relativeTimeRange,
        viewTimeRangeErrorMessage: getViewTimeRangeErrorMessage(),
      });
      return;
    }
    await applySearchFilterUpdates({
      startDate: timeRange.start,
      endDate: timeRange.end,
      relativeTimeRange,
      viewTimeRangeErrorMessage: null,
    });
  };

  const resetSearchFilters = async () => {
    if (ctx.runtime.pendingTimeRangeSearchTimeout != null) {
      clearTimeout(ctx.runtime.pendingTimeRangeSearchTimeout);
      ctx.runtime.pendingTimeRangeSearchTimeout = null;
    }
    if (ctx.runtime.pendingNamedEntityFilterSearchTimeout != null) {
      clearTimeout(ctx.runtime.pendingNamedEntityFilterSearchTimeout);
      ctx.runtime.pendingNamedEntityFilterSearchTimeout = null;
    }
    if (ctx.runtime.pendingWebDomainFilterSearchTimeout != null) {
      clearTimeout(ctx.runtime.pendingWebDomainFilterSearchTimeout);
      ctx.runtime.pendingWebDomainFilterSearchTimeout = null;
    }
    ctx.runtime.latestNamedEntityFilterSearchRequestId += 1;
    ctx.runtime.latestWebDomainFilterSearchRequestId += 1;

    const sharedState = getInitialSharedSearchState({
      ...ctx.deps,
      ...ctx.getInputs(),
    });
    ctx.topBar().setDashboardMobileSearchState("vanilla");

    await applySearchFilterUpdates(
      {
        query: sharedState?.query ?? "",
        draftQuery: sharedState?.query ?? "",
        selectedIndex: undefined,
        isVectorSearchRequired: false,
        relevanceThreshold: DEFAULT_SEARCH_RELEVANCE_THRESHOLD,
        startDate: sharedState?.startDate,
        endDate: sharedState?.endDate,
        relativeTimeRange: "all-time",
        contentTypes: sharedState?.contentTypes ?? [],
        excludedContentTypes: sharedState
          ? []
          : getDefaultDashboardExcludedContentTypes(),
        selectedTagIds: sharedState?.selectedTagIds ?? [],
        selectedNamedEntityIds: [],
        selectedDomains: [],
        domainFilterQuery: "",
        domainFilterOptions: [],
        domainFilterHasMore: false,
        domainFiltersLoadState: ctx.getInputs().sharedSearchScope
          ? "success"
          : "pristine",
        domainFiltersLoadError: null,
        namedEntityFilterQuery: "",
        namedEntityFilterOptions: [],
        namedEntityFilterHasMore: false,
        namedEntityFilterCursor: undefined,
        loadMoreNamedEntityFiltersState: "pristine",
        loadMoreNamedEntityFiltersError: null,
        tagFilterMode:
          sharedState?.tagFilterMode ?? DEFAULT_TAG_FILTER_MATCH_MODE,
        sortBy: sharedState?.sortBy,
        selectedViewId: undefined,
        selectedContentScope: "library",
        selectedViewScope: undefined,
        viewTimeRangeErrorMessage: null,
      },
      { resetSelectionView: true },
    );
    void ctx.filterOptions().loadWebDomainFilterOptions("");
  };

  return {
    runLatestFilterSidebarSearchAfterUiPaint,
    applySearchFilterStateUpdates,
    notifyFiltersOpenChange,
    applySearchFilterUpdates,
    setStartDate,
    setEndDate,
    setRelativeTimeRange,
    resetSearchFilters,
  };
}

export type SearchFilterUpdates = ReturnType<typeof createSearchFilterUpdates>;
