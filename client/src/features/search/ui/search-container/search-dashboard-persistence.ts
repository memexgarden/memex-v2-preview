import type { SearchLogicCore } from "./search-logic-core";
import type { SearchSourceParams } from "./search-source-params";
import { isPersistedDashboardContentScope } from "./filter-sidebar-model";
import type { SearchBackgroundContentInput } from "@/features/search/logic/types";

/** What the dashboard persistence reads from the SearchLogic. */
export interface SearchDashboardPersistenceContext extends Pick<
  SearchLogicCore,
  "deps" | "getInputs" | "getSignal" | "getState" | "plugins"
> {
  readonly source: () => Pick<SearchSourceParams, "getTwitterBotDashboardTid">;
}

/** Saves the dashboard search state, boot parameters, grid column limit and filter sidebar state, and reports failures. */
export function createSearchDashboardPersistence(
  ctx: SearchDashboardPersistenceContext,
) {
  const reportDashboardPreferenceSaveFailure = (error: unknown): void => {
    ctx.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "search-dashboard-preferences-save-failed",
        errorClass: "yellow",
      },
    });
    ctx.getInputs().events.emitDetached({
      type: "showError",
      errorCategory: "yellow",
      message: "Could not save your search preferences.",
    });
  };

  const reportResultCardsPreloadFailure = (error: unknown): void => {
    if (ctx.getSignal().aborted) {
      return;
    }
    ctx.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "search-results:preload-result-cards",
        errorClass: "yellow",
      },
    });
    ctx.getInputs().events.emitDetached({
      type: "showError",
      errorCategory: "yellow",
      message: "Could not load the search result cards.",
    });
  };

  const persistDashboardSearchState = () => {
    if (ctx.getInputs().displayContext !== "dashboard") {
      return;
    }

    if (ctx.getInputs().persistDashboardViewMode === false) {
      if (ctx.getInputs().persistDashboardSearchQuery !== true) {
        return;
      }

      void ctx.deps.bgModules.dashboard
        .persistStateCachePatch({
          search: { query: ctx.getState().query },
        })
        .catch(reportDashboardPreferenceSaveFailure);
      return;
    }

    const { selectedContentScope } = ctx.getState();
    const persistedContentScope = isPersistedDashboardContentScope(
      selectedContentScope,
    )
      ? selectedContentScope
      : undefined;

    void ctx.deps.bgModules.dashboard
      .persistStateCachePatch({
        search: {
          query: ctx.getState().query,
          searchMode: ctx.getState().searchMode,
          searchDepthMode: ctx.getState().searchDepthMode,
          viewMode: ctx.getState().viewMode,
          selectedViewId: ctx.getState().selectedViewId,
          ...(persistedContentScope != null
            ? { contentScope: persistedContentScope }
            : {}),
          filters: {
            startDate: ctx.getState().startDate,
            endDate: ctx.getState().endDate,
            relativeTimeRange: ctx.getState().relativeTimeRange,
            contentTypes: ctx.getState().contentTypes,
            excludedContentTypes: ctx.getState().excludedContentTypes,
            selectedTagIds: ctx.getState().selectedTagIds,
            tagFilterMode: ctx.getState().tagFilterMode,
          },
        },
      })
      .catch(reportDashboardPreferenceSaveFailure);
  };

  /**
   * Saves the request for the boot script to send on the next load, or
   * null when it cannot be replayed as it is: other surfaces, shared and
   * Twitter-bot scopes, and filters resolved at request time.
   */
  const persistBootSearchParams = (params: SearchBackgroundContentInput) => {
    // Only the main dashboard search owns the record; other search
    // surfaces must not overwrite it.
    if (
      ctx.getInputs().displayContext !== "dashboard" ||
      ctx.getInputs().persistDashboardViewMode === false
    ) {
      return;
    }
    const canReplay =
      ctx.getInputs().sharedSearchScope == null &&
      ctx.source().getTwitterBotDashboardTid() == null &&
      ctx.getState().relativeTimeRange === "all-time" &&
      params.namedEntityIds == null &&
      params.contentEntityIds == null &&
      params.dateFrom == null &&
      params.dateTo == null;

    // Replay with the normal first-request policy, not a one-off refresh.
    // Each search has its own request id.
    const replayParams = { ...params };
    delete replayParams.reuseSearchSession;
    delete replayParams.searchRequestId;

    void ctx.deps.bgModules.dashboard
      .persistBootSearchParams(canReplay ? replayParams : null)
      .catch((error: unknown) => {
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the boot request is stored for the next page load also after cleanup, so its failure is still reported.
        ctx.deps.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: "search-boot-params-persist-failed",
            errorClass: "yellow",
          },
        });
      });
  };

  /** Keeps the grid column limit in the dashboard state cache, which the dashboard reads before its first render. */
  const persistDashboardGridMaxColumnCount = (gridMaxColumnCount: number) => {
    void ctx.deps.bgModules.dashboard
      .persistStateCachePatch({ search: { gridMaxColumnCount } })
      .catch((error: unknown) => {
        // oxlint-disable-next-line architecture/logic-signal -- Rule W: the user's column limit is saved also after cleanup, so its failure is still reported.
        ctx.deps.bgModules.errorHandling.events.emitDetached({
          type: "captureError",
          error,
          options: {
            context: "search-grid-column-count-cache-persist-failed",
            errorClass: "yellow",
          },
        });
      });
  };

  const shouldPersistDashboardResultViewMode = (): boolean => {
    return (
      ctx.getInputs().displayContext === "dashboard" &&
      (ctx.getInputs().persistDashboardResultViewMode ??
        ctx.getInputs().persistDashboardViewMode) !== false
    );
  };

  const persistDashboardFilterSidebarState = () => {
    if (
      ctx.getInputs().displayContext !== "dashboard" ||
      ctx.getInputs().persistDashboardViewMode === false
    ) {
      return;
    }

    void ctx.deps.bgModules.dashboard
      .persistStateCachePatch({
        filterSidebar: {
          isOpen: ctx.getState().isFiltersOpen,
          mode: ctx.getState().dashboardFilterSidebarMode,
          collapsedGroups: ctx.plugins.filterFolding.state.collapsedGroups,
          collapsedSections: ctx.plugins.filterFolding.state.collapsedSections,
        },
      })
      .catch(reportDashboardPreferenceSaveFailure);
  };

  return {
    reportDashboardPreferenceSaveFailure,
    reportResultCardsPreloadFailure,
    persistDashboardSearchState,
    persistBootSearchParams,
    persistDashboardGridMaxColumnCount,
    shouldPersistDashboardResultViewMode,
    persistDashboardFilterSidebarState,
  };
}

export type SearchDashboardPersistence = ReturnType<
  typeof createSearchDashboardPersistence
>;
