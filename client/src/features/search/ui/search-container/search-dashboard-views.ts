import { Effect, Result } from "effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import { runSearch } from "./run-search";
import type { SearchLogicCore } from "./search-logic-core";
import type { SearchLogicRuntime } from "./search-logic-runtime";
import type { SearchSourceParams } from "./search-source-params";
import type { SearchPerformanceTrigger } from "@app/common/features/search-performance/types";
import type { SearchResultSelection } from "./search-result-selection";
import type { DashboardSearchStateCache } from "@/features/dashboard/types";
import type { SearchFilterSearchMode } from "./search-logic-types";
import type { SearchFilterUpdates } from "./search-filter-updates";
import type {
  ViewListItem,
  ViewEntity,
} from "@app/common/features/views/types";
import {
  getInitialSharedSearchState,
  getSharedLockState,
} from "../../utils/search-shared-definition";
import { DEFAULT_SEARCH_RELEVANCE_THRESHOLD } from "@/features/search/utils/stream-search-request";
import {
  getInitialDashboardSearchState,
  getInitialSelectedDashboardViewId,
} from "../../utils/search-initial-state";
import { getDefaultDashboardExcludedContentTypes } from "../../utils/search-initial-filter-state";
import { DEFAULT_TAG_FILTER_MATCH_MODE } from "./tag-filter-match-mode";
import {
  DEFAULT_COLLAPSED_FILTER_SECTIONS,
  getDashboardViewFilterScope,
  getCollapsedFilterSectionsForSelectedView,
  type DashboardContentScope,
} from "./filter-sidebar-model";

/** What the dashboard views read and change in the SearchLogic. */
export interface SearchDashboardViewsContext extends Pick<
  SearchLogicCore,
  "deps" | "getInputs" | "getSignal" | "getState" | "plugins" | "setState"
> {
  readonly runtime: Pick<
    SearchLogicRuntime,
    "hasUserChangedContentScope" | "initialSearchSettled"
  >;
  readonly source: () => Pick<
    SearchSourceParams,
    "hasExplicitEmptyDashboardSourceFilter"
  >;
  readonly loadContent: (options?: {
    reuseSearchSession?: boolean;
    performance?: SearchPerformanceTrigger;
  }) => Promise<void>;
  readonly selection: () => Pick<SearchResultSelection, "resetSelectionState">;
  readonly applyDashboardSearchCacheOverrides: (
    dashboardSearchState: DashboardSearchStateCache,
    options?: { searchMode?: SearchFilterSearchMode },
  ) => Promise<void>;
  readonly filterUpdates: () => Pick<
    SearchFilterUpdates,
    "applySearchFilterUpdates"
  >;
}

/** Loads the dashboard views, resolves view deep links and selects a view or content scope. */
export function createSearchDashboardViews(ctx: SearchDashboardViewsContext) {
  /** A view deep link whose view was not in the views list yet; selected once the views arrive. */
  let unresolvedDashboardViewDeepLinkId: string | undefined;

  const syncAvailableViews = (availableViews: ViewListItem[]) => {
    if (ctx.getState().availableViews === availableViews) {
      return;
    }

    const hadEmptyViewsScope =
      ctx.runtime.initialSearchSettled &&
      ctx.getInputs().displayContext === "dashboard" &&
      ctx.getState().selectedContentScope === "views" &&
      ctx.source().hasExplicitEmptyDashboardSourceFilter();
    ctx.setState({ availableViews });
    applyUnresolvedDashboardViewDeepLink(availableViews);

    if (
      hadEmptyViewsScope &&
      ctx.getState().selectedViewId == null &&
      !ctx.source().hasExplicitEmptyDashboardSourceFilter()
    ) {
      const signal = ctx.getSignal();
      void runSearch(
        Effect.tryPromise({
          try: () => ctx.loadContent({ performance: "filter-change" }),
          catch: (error) => error,
        }).pipe(
          Effect.catch((error) =>
            Effect.sync(() => {
              if (signal.aborted) return;
              ctx.deps.bgModules.errorHandling.events.emitDetached({
                type: "captureError",
                error,
                options: {
                  context: "search-load-available-views-failed",
                  errorClass: "yellow",
                },
              });
            }),
          ),
        ),
        signal,
        undefined,
      );
    }
  };

  /**
   * The deep link was resolved before the user's views were loaded, so the
   * first results are the library's. Selects the view and searches again.
   */
  const applyUnresolvedDashboardViewDeepLink = (
    views: ViewListItem[],
  ): void => {
    const viewId = unresolvedDashboardViewDeepLinkId;
    if (viewId == null) {
      return;
    }
    const view = views.find((item) => item.id === viewId);
    if (view == null) {
      return;
    }
    unresolvedDashboardViewDeepLinkId = undefined;
    void selectDashboardView(view.id, { view });
  };

  const syncStateToCurrentSharedScope = () => {
    const sharedState = getInitialSharedSearchState({
      ...ctx.deps,
      ...ctx.getInputs(),
    });
    ctx.selection().resetSelectionState({ persist: false });

    if (!sharedState) {
      return;
    }

    ctx.setState({
      query: sharedState.query,
      draftQuery: sharedState.query,
      searchMode: "lexical",
      searchDepthMode: "thorough",
      selectedIndex: undefined,
      isVectorSearchRequired: false,
      relevanceThreshold: DEFAULT_SEARCH_RELEVANCE_THRESHOLD,
      startDate: sharedState.startDate,
      endDate: sharedState.endDate,
      relativeTimeRange: "all-time",
      contentTypes: sharedState.contentTypes,
      excludedContentTypes: [],
      selectedTagIds: sharedState.selectedTagIds,
      tagFilterMode: sharedState.tagFilterMode,
      sortBy: sharedState.sortBy,
      canLoadMore: false,
      ...getSharedLockState({
        ...ctx.deps,
        ...ctx.getInputs(),
      }),
    });
  };

  const getPendingDashboardViewDeepLinkId = (): string | undefined => {
    if (
      ctx.getInputs().displayContext !== "dashboard" ||
      ctx.getInputs().isDirectViewRoute === true
    ) {
      return undefined;
    }
    return ctx.getInputs().initialSelectedDashboardViewId;
  };

  const resolveInitialDashboardView = (viewId: string): Promise<void> =>
    runSearch(resolveDashboardViewDeepLink(viewId), ctx.getSignal(), undefined);

  const resolveDashboardViewDeepLink = (
    viewId: string,
  ): Effect.Effect<void, unknown> =>
    Effect.gen(function* () {
      const viewsPlugin = ctx.deps.globalLogic.plugins?.views;
      const isRequestedView = (item: ViewListItem) => item.id === viewId;
      let views =
        viewsPlugin?.state.views ?? ctx.getState().availableViews ?? [];

      if (
        !views.some(isRequestedView) &&
        typeof viewsPlugin?.loadViewsIntoCache === "function"
      ) {
        const loaded = yield* Effect.result(
          cacheRead(() =>
            viewsPlugin.loadViewsIntoCache({
              force: viewsPlugin.state.loadState === "success",
            }),
          ),
        );
        // The views plugin has shown and reported a failure.
        views = Result.isSuccess(loaded)
          ? loaded.success.views
          : (viewsPlugin.state.views ?? views);
      }

      ctx.setState({ availableViews: views });
      const matchedView = views.find(isRequestedView);
      if (matchedView != null) {
        unresolvedDashboardViewDeepLinkId = undefined;
        yield* cacheRead(() =>
          selectDashboardView(matchedView.id, {
            view: matchedView,
            searchMode: "none",
          }),
        );
        return;
      }

      unresolvedDashboardViewDeepLinkId = viewId;
      if (ctx.getState().selectedViewId === viewId) {
        ctx.setState({
          selectedViewId: undefined,
          selectedViewScope: undefined,
          selectedContentScope: "library",
          viewTimeRangeErrorMessage: null,
        });
      }
    });

  const loadDashboardViews = (
    options: { searchMode?: SearchFilterSearchMode } = {},
  ): Promise<void> =>
    runSearch(selectStoredDashboardView(options), ctx.getSignal(), undefined);

  const selectStoredDashboardView = (options: {
    searchMode?: SearchFilterSearchMode;
  }): Effect.Effect<void, unknown> =>
    Effect.gen(function* () {
      if (ctx.getInputs().displayContext !== "dashboard") {
        return;
      }
      const initialState = { ...ctx.deps, ...ctx.getInputs() };
      const dashboardSearchState = getInitialDashboardSearchState(initialState);
      const viewId = getInitialSelectedDashboardViewId(initialState);

      syncAvailableViews(ctx.deps.globalLogic.plugins.views.state.views);

      if (
        !viewId ||
        (ctx.getState().selectedViewId === viewId &&
          ctx.getState().selectedViewScope != null)
      ) {
        return;
      }
      yield* cacheRead(() =>
        selectDashboardView(viewId, { searchMode: options.searchMode }),
      );
      if (dashboardSearchState?.selectedViewId != null) {
        yield* cacheRead(() =>
          ctx.applyDashboardSearchCacheOverrides(dashboardSearchState, {
            searchMode: options.searchMode,
          }),
        );
      }
    });

  const selectDashboardView = async (
    viewId?: string,
    options: {
      searchMode?: SearchFilterSearchMode;
      view?: ViewEntity;
    } = {},
  ) => {
    if (!viewId) {
      const sharedState = getInitialSharedSearchState({
        ...ctx.deps,
        ...ctx.getInputs(),
      });
      const { collapsedSections } = ctx.plugins.filterFolding.state;

      await ctx.filterUpdates().applySearchFilterUpdates(
        {
          query: sharedState?.query ?? "",
          draftQuery: sharedState?.query ?? "",
          selectedIndex: undefined,
          isVectorSearchRequired: false,
          startDate: sharedState?.startDate,
          endDate: sharedState?.endDate,
          relativeTimeRange: "all-time",
          contentTypes: sharedState?.contentTypes ?? [],
          excludedContentTypes: sharedState
            ? []
            : getDefaultDashboardExcludedContentTypes(),
          selectedTagIds: sharedState?.selectedTagIds ?? [],
          tagFilterMode:
            sharedState?.tagFilterMode ?? DEFAULT_TAG_FILTER_MATCH_MODE,
          sortBy: sharedState?.sortBy,
          selectedViewId: undefined,
          selectedContentScope: "views",
          selectedViewScope: undefined,
          viewTimeRangeErrorMessage: null,
          collapsedFilterSections: {
            ...DEFAULT_COLLAPSED_FILTER_SECTIONS,
            favorites: collapsedSections.favorites,
            views: false,
            timeRange: collapsedSections.timeRange,
            contentTypes: collapsedSections.contentTypes,
            tags: collapsedSections.tags,
          },
        },
        {
          searchMode: options.searchMode,
        },
      );
      return;
    }

    const view =
      options.view ??
      ctx.getState().availableViews.find((item) => item.id === viewId);
    if (!view) {
      return;
    }

    const viewScope = getDashboardViewFilterScope(view);
    const query = ctx.getState().query;
    const isVectorSearchRequired =
      ctx.getState().searchMode === "hybrid" && query.trim() !== "";
    const { collapsedSections } = ctx.plugins.filterFolding.state;

    await ctx.filterUpdates().applySearchFilterUpdates(
      {
        selectedContentScope: "views",
        selectedViewId: view.id,
        selectedViewScope: viewScope,
        viewTimeRangeErrorMessage: null,
        collapsedFilterSections: {
          ...getCollapsedFilterSectionsForSelectedView(viewScope),
          favorites: collapsedSections.favorites,
          views: false,
          searchTerms: viewScope.query ? false : collapsedSections.searchTerms,
          contentTypes:
            viewScope.contentTypes.length > 0 ||
            viewScope.excludedContentTypes.length > 0
              ? false
              : collapsedSections.contentTypes,
          tags: viewScope.tagIds.length > 0 ? false : collapsedSections.tags,
          timeRange:
            viewScope.timeRange.start != null || viewScope.timeRange.end != null
              ? false
              : collapsedSections.timeRange,
        },
        selectedIndex: undefined,
        isVectorSearchRequired,
        startDate: viewScope.timeRange.start,
        endDate: viewScope.timeRange.end,
        relativeTimeRange: "all-time",
        contentTypes: viewScope.contentTypes,
        excludedContentTypes: viewScope.excludedContentTypes,
        selectedTagIds: viewScope.tagIds,
        tagFilterMode: DEFAULT_TAG_FILTER_MATCH_MODE,
      },
      {
        searchMode: options.searchMode,
      },
    );
  };

  const selectDashboardContentScope = async (
    selectedContentScope: DashboardContentScope,
    options: {
      resetTagFilters?: boolean;
    } = {},
  ) => {
    if (
      selectedContentScope === "page" &&
      (ctx.getInputs().pageScopeContentEntityId?.trim().length ?? 0) === 0
    ) {
      return;
    }

    if (
      ctx.getState().selectedContentScope === selectedContentScope &&
      ctx.getState().selectedViewId == null &&
      !options.resetTagFilters
    ) {
      return;
    }

    ctx.runtime.hasUserChangedContentScope = true;
    const nextQuery =
      selectedContentScope === "page"
        ? ctx.getState().draftQuery
        : ctx.getState().query;

    await ctx.filterUpdates().applySearchFilterUpdates({
      query: nextQuery,
      draftQuery: ctx.getState().draftQuery,
      selectedIndex: undefined,
      isVectorSearchRequired:
        selectedContentScope !== "page" &&
        ctx.getState().searchMode === "hybrid" &&
        nextQuery.trim() !== "",
      startDate: ctx.getState().startDate,
      endDate: ctx.getState().endDate,
      relativeTimeRange: ctx.getState().relativeTimeRange,
      contentTypes: ctx.getState().contentTypes,
      excludedContentTypes: ctx.getState().excludedContentTypes,
      selectedTagIds: options.resetTagFilters
        ? []
        : ctx.getState().selectedTagIds,
      tagFilterMode: options.resetTagFilters
        ? DEFAULT_TAG_FILTER_MATCH_MODE
        : ctx.getState().tagFilterMode,
      sortBy: ctx.getState().sortBy,
      selectedViewId: undefined,
      selectedContentScope,
      selectedViewScope: undefined,
      viewTimeRangeErrorMessage: null,
      collapsedFilterSections:
        ctx.plugins.filterFolding.state.collapsedSections,
    });
  };

  return {
    syncAvailableViews,
    syncStateToCurrentSharedScope,
    getPendingDashboardViewDeepLinkId,
    resolveInitialDashboardView,
    loadDashboardViews,
    selectDashboardView,
    selectDashboardContentScope,
  };
}

export type SearchDashboardViews = ReturnType<
  typeof createSearchDashboardViews
>;
