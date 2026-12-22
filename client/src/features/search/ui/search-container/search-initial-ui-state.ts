import type { SearchLogicCore } from "./search-logic-core";
import type { SearchLogicRuntime } from "./search-logic-runtime";
import type { SearchFilterUpdates } from "./search-filter-updates";
import type { SearchDashboardPersistence } from "./search-dashboard-persistence";
import type { SearchResultMerges } from "./search-result-merges";
import type { SearchResultMutations } from "./search-result-mutations";
import type { SearchContainerWidth } from "./search-container-width";
import type { SearchEventStreams } from "./search-event-streams";
import type { DashboardSearchStateCache } from "@/features/dashboard/state-cache";
import type { SearchFilterSearchMode } from "./search-logic-types";
import { DASHBOARD_SEARCH_VIEW_MODE_STORAGE_KEY } from "../../storage";
import {
  isResultCardViewMode,
  isDashboardFilterSidebarMode,
} from "../../utils/search-initial-filter-state";
import { parsePersistedGridColumnCount } from "./grid-layout";
import type { ContentEntity } from "@app/common/features/page-interactions/types";

/** What the initial UI state load and the entity events read and change in the SearchLogic. */
export interface SearchInitialUiStateContext extends Pick<
  SearchLogicCore,
  "deps" | "executeTask" | "getInputs" | "getSignal" | "getState" | "setState"
> {
  readonly runtime: Pick<
    SearchLogicRuntime,
    | "inputsReady"
    | "latestFilterSidebarSearchRequestId"
    | "latestNamedEntityFilterSearchRequestId"
    | "latestSearchId"
    | "latestWebDomainFilterSearchRequestId"
    | "pendingExternalAgentRequest"
    | "pendingNamedEntityFilterSearchTimeout"
    | "pendingTimeRangeSearchTimeout"
    | "pendingWebDomainFilterSearchTimeout"
    | "unobserveContainerResize"
  >;
  readonly filterUpdates: () => Pick<
    SearchFilterUpdates,
    "applySearchFilterUpdates" | "notifyFiltersOpenChange"
  >;
  readonly persist: () => Pick<
    SearchDashboardPersistence,
    | "persistDashboardGridMaxColumnCount"
    | "shouldPersistDashboardResultViewMode"
  >;
  readonly merges: () => Pick<
    SearchResultMerges,
    "mergeCreatedEntityIntoResults" | "mergeUpdatedEntityIntoResults"
  >;
  readonly mutations: () => Pick<
    SearchResultMutations,
    "removePendingSearchEntriesForResultIds"
  >;
  readonly container: () => Pick<
    SearchContainerWidth,
    "clearPendingContainerWidthUpdate"
  >;
  readonly streams: () => Pick<SearchEventStreams, "abortActiveSearchStreams">;
}

/** Loads the initial UI state and the dashboard cache, applies entity events and cleans up when the Logic stops. */
export function createSearchInitialUiState(ctx: SearchInitialUiStateContext) {
  const applyDashboardSearchCacheOverrides = async (
    dashboardSearchState: DashboardSearchStateCache,
    options: { searchMode?: SearchFilterSearchMode } = {},
  ): Promise<void> => {
    const query = dashboardSearchState.query;
    const isVectorSearchRequired =
      dashboardSearchState.searchMode === "hybrid" && query.trim() !== "";

    ctx.setState({
      searchMode: dashboardSearchState.searchMode,
      searchDepthMode: "thorough",
    });
    await ctx.filterUpdates().applySearchFilterUpdates(
      {
        query,
        draftQuery: query,
        selectedIndex: undefined,
        isVectorSearchRequired,
        startDate: dashboardSearchState.filters.startDate,
        endDate: dashboardSearchState.filters.endDate,
        relativeTimeRange: dashboardSearchState.filters.relativeTimeRange,
        contentTypes: dashboardSearchState.filters.contentTypes,
        excludedContentTypes: dashboardSearchState.filters.excludedContentTypes,
        selectedTagIds: dashboardSearchState.filters.selectedTagIds,
        tagFilterMode: dashboardSearchState.filters.tagFilterMode,
      },
      {
        searchMode: options.searchMode,
      },
    );
  };

  const loadInitialUiState = async (): Promise<boolean> => {
    const signal = ctx.getSignal();
    let didInitialize = false;
    await ctx.executeTask("initLoad", async () => {
      try {
        const shouldForceClosedOnMobileDashboard =
          ctx.getInputs().displayContext === "dashboard" &&
          ctx.getInputs().dashboardViewType === "mobilePhone";
        const [
          _selectionInit,
          isFiltersOpen,
          persistedDashboardViewMode,
          persistedGridMaxColumnCount,
          persistedDashboardFilterSidebarMode,
          persistedSelectedContentIds,
        ] = await Promise.all([
          ctx.getInputs().selectionController?.initializeFromStorage() ??
            Promise.resolve(),
          ctx.getInputs().displayContext === "dashboard"
            ? Promise.resolve(
                ctx.getInputs().initialDashboardFilterSidebarState?.isOpen,
              )
            : ctx.deps.bgModules.settings.getLocalSetting(
                "isSearchFiltersOpen",
              ),
          ctx.persist().shouldPersistDashboardResultViewMode()
            ? ctx.deps.bgModules.dashboard.getPersistedValue(
                DASHBOARD_SEARCH_VIEW_MODE_STORAGE_KEY,
              )
            : Promise.resolve(null),
          ctx.deps.bgModules.searchPersistence.getGridMaxColumnCount(),
          ctx.getInputs().displayContext === "dashboard"
            ? Promise.resolve(
                ctx.getInputs().initialDashboardFilterSidebarState?.mode,
              )
            : Promise.resolve(null),
          !ctx.getInputs().selectionController
            ? ctx.deps.bgModules.searchPersistence.getSelectedContentIds()
            : Promise.resolve(null),
        ]);
        if (signal.aborted) {
          return;
        }

        if (
          !ctx.getInputs().selectionController &&
          Array.isArray(persistedSelectedContentIds)
        ) {
          ctx.setState({
            selectedContentIds: persistedSelectedContentIds,
          });
        }

        if (
          !shouldForceClosedOnMobileDashboard &&
          typeof isFiltersOpen === "boolean"
        ) {
          ctx.filterUpdates().notifyFiltersOpenChange(isFiltersOpen);
          ctx.setState({ isFiltersOpen });
        }

        if (
          ctx.getInputs().displayContext === "dashboard" &&
          ctx.getInputs().persistDashboardViewMode !== false &&
          isResultCardViewMode(persistedDashboardViewMode)
        ) {
          ctx.setState({
            viewMode: persistedDashboardViewMode,
          });
        }

        const gridMaxColumnCount = parsePersistedGridColumnCount(
          persistedGridMaxColumnCount,
        );
        if (
          gridMaxColumnCount != null &&
          gridMaxColumnCount !== ctx.getState().gridMaxColumnCount
        ) {
          ctx.setState({ gridMaxColumnCount });
          // The dashboard's copy was missing or out of date, so the
          // next first render takes this one.
          if (
            ctx.getInputs().displayContext === "dashboard" &&
            ctx.getInputs().persistDashboardViewMode !== false &&
            ctx.getInputs().initialDashboardSearchState != null
          ) {
            ctx
              .persist()
              .persistDashboardGridMaxColumnCount(gridMaxColumnCount);
          }
        }

        if (ctx.getInputs().displayContext === "dashboard") {
          ctx.setState({
            dashboardFilterSidebarMode: isDashboardFilterSidebarMode(
              persistedDashboardFilterSidebarMode,
            )
              ? persistedDashboardFilterSidebarMode
              : "locked",
          });
        }
        didInitialize = true;
      } catch (error) {
        if (signal.aborted) {
          return;
        }
        ctx.deps.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: "search-initial-preferences-load-failed",
            errorClass: "yellow",
          },
        });
        ctx.getInputs().events.emitDetached({
          type: "showError",
          errorCategory: "yellow",
          message: "Could not load your search preferences.",
        });
        throw error;
      }
    });
    return didInitialize && !signal.aborted;
  };

  /**
   * Loads the note presence of the shown results that changed on another
   * touchpoint or on the server. Without ids every shown result reloads,
   * its entity included; with ids the global logic already reloads those.
   */
  const refreshResultsChangedElsewhere = (
    entityIds: Set<string> | null,
  ): void => {
    const signal = ctx.getSignal();
    const results = ctx
      .getState()
      .filteredResults.filter(
        (result) =>
          !result.isFake && (entityIds == null || entityIds.has(result.id)),
      );
    if (results.length === 0) {
      return;
    }
    const searchId = ctx.runtime.latestSearchId;
    void Promise.all([
      ctx.deps.bgModules.search.loadSearchResultNotePresence({
        results,
      }),
      entityIds == null
        ? ctx.deps.globalLogic.refreshContentEntities(
            results.map((result) => result.id),
          )
        : undefined,
    ])
      .then(([notePresence]) => {
        if (signal.aborted || searchId !== ctx.runtime.latestSearchId) {
          return;
        }
        ctx.setState({
          searchResultNotePresenceByContentEntityId: {
            ...ctx.getState().searchResultNotePresenceByContentEntityId,
            ...notePresence,
          },
        });
      })
      .catch((error: unknown) => {
        // Rule W: a failure is reported also when the page has closed.
        ctx.deps.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: "search-results:refresh-changed-elsewhere",
            errorClass: "yellow",
          },
        });
      });
  };

  const applyEntityEvent = (event: {
    type: "entityCreated" | "entityUpdated";
    entity: ContentEntity;
  }): void => {
    if (event.type === "entityCreated") {
      const shouldMergePendingPdfImport =
        ctx.getInputs().displayContext === "dashboard" &&
        event.entity.type === "pdf" &&
        ctx
          .getState()
          .filteredResults.some(
            (result) =>
              result.fakeType === "pending-pdf-import" &&
              result.pendingPdfImport?.status === "uploading",
          );
      const nextResults = shouldMergePendingPdfImport
        ? ctx.merges().mergeUpdatedEntityIntoResults(event.entity)
        : ctx.merges().mergeCreatedEntityIntoResults(event.entity);
      if (nextResults !== ctx.getState().filteredResults) {
        ctx.setState({ filteredResults: nextResults });
      }
      ctx
        .mutations()
        .removePendingSearchEntriesForResultIds(
          nextResults.map((result) => result.id),
        );
    } else {
      const nextResults = ctx
        .merges()
        .mergeUpdatedEntityIntoResults(event.entity);
      if (nextResults !== ctx.getState().filteredResults) {
        ctx.setState({ filteredResults: nextResults });
      }
    }
  };

  const onCleanup = async (): Promise<void> => {
    ctx.runtime.inputsReady = false;
    ctx.deps.globalLogic.releaseDeferredBootBundle?.();
    ctx.runtime.pendingExternalAgentRequest?.window?.close();
    ctx.runtime.pendingExternalAgentRequest = null;
    // Invalidate callbacks that are waiting for a paint or a background
    // response before disposing this logic instance.
    ctx.runtime.latestFilterSidebarSearchRequestId += 1;
    ctx.runtime.latestNamedEntityFilterSearchRequestId += 1;
    ctx.runtime.latestWebDomainFilterSearchRequestId += 1;
    if (ctx.runtime.pendingTimeRangeSearchTimeout != null) {
      window.clearTimeout(ctx.runtime.pendingTimeRangeSearchTimeout);
      ctx.runtime.pendingTimeRangeSearchTimeout = null;
    }
    if (ctx.runtime.pendingNamedEntityFilterSearchTimeout != null) {
      window.clearTimeout(ctx.runtime.pendingNamedEntityFilterSearchTimeout);
      ctx.runtime.pendingNamedEntityFilterSearchTimeout = null;
    }
    if (ctx.runtime.pendingWebDomainFilterSearchTimeout != null) {
      window.clearTimeout(ctx.runtime.pendingWebDomainFilterSearchTimeout);
      ctx.runtime.pendingWebDomainFilterSearchTimeout = null;
    }
    ctx.container().clearPendingContainerWidthUpdate();
    ctx.runtime.unobserveContainerResize?.();
    ctx.runtime.unobserveContainerResize = null;
    await ctx.streams().abortActiveSearchStreams();
  };

  return {
    applyDashboardSearchCacheOverrides,
    loadInitialUiState,
    refreshResultsChangedElsewhere,
    applyEntityEvent,
    onCleanup,
  };
}

export type SearchInitialUiState = ReturnType<
  typeof createSearchInitialUiState
>;
