import { Effect, Result } from "effect";
import type { SearchLogicCore } from "./search-logic-core";
import type { SearchSourceParams } from "./search-source-params";
import { isPersistedDashboardContentScope } from "./filter-sidebar-model";
import { DASHBOARD_SEARCH_VIEW_MODE_STORAGE_KEY } from "../../storage/search-storage";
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
  type DashboardStatePatch = Parameters<
    typeof ctx.deps.bgModules.dashboard.persistStateCachePatch
  >[0];

  const getPageUserId = () => ctx.deps.globalLogic.state.user?.id;

  const reportDashboardPreferenceSaveFailure = (error: unknown): void => {
    ctx.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: {
        context: "search-dashboard-preferences-save-failed",
        errorClass: "yellow",
      },
    });
    ctx.deps.globalLogic.events.emitDetached({
      type: "showError",
      errorCategory: "yellow",
      message: "Could not save your search preferences.",
    });
  };

  /** Rule W: the save and the report of its failure finish also after the page closes. */
  const saveAfterClose = (
    save: () => Promise<void>,
    reportFailure: (error: unknown) => void,
  ): void => {
    void Effect.runPromise(
      Effect.uninterruptible(
        Effect.gen(function* () {
          const saved = yield* Effect.result(
            Effect.tryPromise({ try: save, catch: (error) => error }),
          );
          if (Result.isSuccess(saved)) return;
          yield* Effect.sync(() => reportFailure(saved.failure));
        }),
      ),
    );
  };

  const reportCacheSaveFailure = (context: string) => (error: unknown) =>
    ctx.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: { context, errorClass: "yellow" },
    });

  const saveDashboardPreferences = (
    patch: DashboardStatePatch,
    reportFailure = reportDashboardPreferenceSaveFailure,
  ): void => {
    const userId = getPageUserId();
    saveAfterClose(
      () => ctx.deps.bgModules.dashboard.persistStateCachePatch(patch, userId),
      reportFailure,
    );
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

      saveDashboardPreferences({ search: { query: ctx.getState().query } });
      return;
    }

    const { selectedContentScope } = ctx.getState();
    const persistedContentScope = isPersistedDashboardContentScope(
      selectedContentScope,
    )
      ? selectedContentScope
      : undefined;

    saveDashboardPreferences({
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
    });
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

    const userId = getPageUserId();
    saveAfterClose(
      () =>
        ctx.deps.bgModules.dashboard.persistBootSearchParams(
          canReplay ? replayParams : null,
          userId,
        ),
      reportCacheSaveFailure("search-boot-params-persist-failed"),
    );
  };

  /** Keeps the grid column limit in the dashboard state cache, which the dashboard reads before its first render. */
  const persistDashboardGridMaxColumnCount = (gridMaxColumnCount: number) =>
    saveDashboardPreferences(
      { search: { gridMaxColumnCount } },
      reportCacheSaveFailure("search-grid-column-count-cache-persist-failed"),
    );

  const persistDashboardViewMode = (viewMode: "list" | "grid") => {
    if (
      ctx.getInputs().displayContext === "dashboard" &&
      ctx.getInputs().persistDashboardViewMode !== false
    ) {
      saveDashboardPreferences({ search: { viewMode } });
    }
    if (shouldPersistDashboardResultViewMode()) {
      saveAfterClose(
        () =>
          ctx.deps.bgModules.dashboard.setPersistedValue(
            DASHBOARD_SEARCH_VIEW_MODE_STORAGE_KEY,
            viewMode,
          ),
        reportDashboardPreferenceSaveFailure,
      );
    }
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

    saveDashboardPreferences({
      filterSidebar: {
        isOpen: ctx.getState().isFiltersOpen,
        mode: ctx.getState().dashboardFilterSidebarMode,
        collapsedGroups: ctx.plugins.filterFolding.state.collapsedGroups,
        collapsedSections: ctx.plugins.filterFolding.state.collapsedSections,
      },
    });
  };

  return {
    reportDashboardPreferenceSaveFailure,
    reportResultCardsPreloadFailure,
    persistDashboardSearchState,
    persistBootSearchParams,
    persistDashboardGridMaxColumnCount,
    persistDashboardViewMode,
    shouldPersistDashboardResultViewMode,
    persistDashboardFilterSidebarState,
  };
}

export type SearchDashboardPersistence = ReturnType<
  typeof createSearchDashboardPersistence
>;
