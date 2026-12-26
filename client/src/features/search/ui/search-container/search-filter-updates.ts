import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { cacheRead } from "@/features/core/utils/cache-read";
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
import { runSearch } from "./run-search";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";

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
    "hasUserChangedContentScope" | "lastNonPageContentScope"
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
    | "cancelFilterOptionReads"
    | "loadWebDomainFilterOptions"
    | "requestNamedEntityFilterOptions"
  >;
}

/** Applies filter changes to the state and runs the search for them, including the date range checks. */
export function createSearchFilterUpdates(ctx: SearchFilterUpdatesContext) {
  /** The search of the latest filter change, until its search starts. */
  const sidebarSearchRequest = new LatestRequest(ctx.getSignal);

  /** A later filter change or a close cancels the wait before the search. */
  const runLatestFilterSidebarSearchAfterUiPaint = (
    search: () => Promise<void>,
    { delayMs = 0 }: { delayMs?: number } = {},
  ): Promise<void> =>
    runSearch(
      (delayMs > 0 ? Effect.sleep(delayMs) : Effect.void).pipe(
        Effect.andThen(Effect.promise(waitForNextPaint)),
        Effect.andThen(cacheRead(search)),
      ),
      sidebarSearchRequest.start(),
      undefined,
    );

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

  const applySearchFilterUpdatesEffect = (
    updates: SearchFilterCommitStateUpdates,
    options: {
      resetSelectionView?: boolean;
      runSearch?: () => Promise<void>;
      searchMode?: SearchFilterSearchMode;
    } = {},
  ): Effect.Effect<void, unknown> =>
    Effect.gen(function* () {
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

      if (searchMode === "debounced") {
        void runLatestFilterSidebarSearchAfterUiPaint(
          () => ctx.loadContent({ reuseSearchSession: true }),
          { delayMs: TIME_RANGE_SEARCH_DEBOUNCE_MS },
        );
        return;
      }

      yield* cacheRead(() =>
        runLatestFilterSidebarSearchAfterUiPaint(
          options.runSearch ??
            (() => ctx.loadContent({ reuseSearchSession: true })),
        ),
      );
    });

  const applySearchFilterUpdates = (
    ...args: Parameters<typeof applySearchFilterUpdatesEffect>
  ): Promise<void> =>
    runBoundaryEffect(applySearchFilterUpdatesEffect(...args));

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

  const resetSearchFilters = (): Promise<void> =>
    runBoundaryEffect(
      Effect.gen(function* () {
        ctx.filterOptions().cancelFilterOptionReads();

        const sharedState = getInitialSharedSearchState({
          ...ctx.deps,
          ...ctx.getInputs(),
        });
        ctx.topBar().setDashboardMobileSearchState("vanilla");

        yield* applySearchFilterUpdatesEffect(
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
        void ctx.filterOptions().loadWebDomainFilterOptions();
        ctx.filterOptions().requestNamedEntityFilterOptions();
      }),
    );

  return {
    runLatestFilterSidebarSearchAfterUiPaint,
    applySearchFilterStateUpdates,
    notifyFiltersOpenChange,
    applySearchFilterUpdates,
    applySearchFilterUpdatesEffect,
    setStartDate,
    setEndDate,
    setRelativeTimeRange,
    resetSearchFilters,
  };
}

export type SearchFilterUpdates = ReturnType<typeof createSearchFilterUpdates>;
