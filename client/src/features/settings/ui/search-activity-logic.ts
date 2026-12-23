import { Effect } from "effect";
import { Logic, type TaskState } from "@app/common/features/core/logic/logic";
import {
  SEARCH_PERFORMANCE_MODES,
  SEARCH_PERFORMANCE_SPEED_ACTIONS,
  SEARCH_PERFORMANCE_SPEED_PERIODS,
  type RecentSearchEntry,
  type SearchPerformanceMode,
  type SearchPerformanceSpeedAction,
  type SearchPerformanceSpeedPeriod,
  type SearchPerformanceSummary,
} from "@app/common/features/search-performance/types";
import type { ExtUIContextType } from "@/features/core/live/ui/types";

/** Days that the speeds and the recent counts of the page cover. */
export const SEARCH_ACTIVITY_WINDOW_DAYS = 30;
const RECENT_SEARCHES_PAGE_SIZE = 20;

export interface SearchActivityLogicState {
  speedMode: SearchPerformanceMode;
  speedAction: SearchPerformanceSpeedAction;
  speedPeriod: SearchPerformanceSpeedPeriod;
  summary: SearchPerformanceSummary | null;
  loadSummaryState: TaskState;
  loadSummaryError: string | null;
  /** Newest first; each load adds the page after the last entry. */
  recentSearches: RecentSearchEntry[];
  /** The last load found entries after the ones shown. */
  hasMoreRecentSearches: boolean;
  loadRecentSearchesState: TaskState;
  loadRecentSearchesError: string | null;
}

type SearchActivityLogicDeps = {
  bgModules: Pick<
    ExtUIContextType["bgModules"],
    "searchPerformance" | "errorHandling"
  >;
};

/**
 * The "Search & activity" settings page. It loads its data itself, not
 * through a global plugin: only this page shows it, and each visit shows
 * fresh figures.
 */
export class SearchActivityLogic extends Logic<
  SearchActivityLogicDeps,
  SearchActivityLogicState
> {
  constructor(deps: SearchActivityLogicDeps) {
    super({
      deps,
      initialState: {
        speedMode: "browse",
        speedAction: "page1",
        speedPeriod: "days",
        summary: null,
        loadSummaryState: "pristine",
        loadSummaryError: null,
        recentSearches: [],
        hasMoreRecentSearches: false,
        loadRecentSearchesState: "pristine",
        loadRecentSearchesError: null,
      },
    });
  }

  setSpeedMode = (value: unknown): void => {
    const mode = SEARCH_PERFORMANCE_MODES.find((mode) => mode === value);
    if (mode != null) this.setState({ speedMode: mode });
  };

  setSpeedAction = (value: unknown): void => {
    const action = SEARCH_PERFORMANCE_SPEED_ACTIONS.find(
      (action) => action === value,
    );
    if (action != null) this.setState({ speedAction: action });
  };

  /** Takes the pressed values of the 24h/days/weeks toggle group. */
  setSpeedPeriod = (values: readonly unknown[]): void => {
    const period = SEARCH_PERFORMANCE_SPEED_PERIODS.find(
      (period) => period === values[0],
    );
    if (period != null) this.setState({ speedPeriod: period });
  };

  protected async onInitialize(): Promise<void> {
    // Not awaited: a cleanup waits for onInitialize, and each load keeps its own task state.
    void this.loadSummary();
    void this.loadMoreRecentSearches();
  }

  loadSummary = async (): Promise<void> => {
    const { searchPerformance } = this.deps.bgModules;
    await this.executeTask("loadSummary", () =>
      Effect.tryPromise({
        try: (signal) =>
          searchPerformance.getMySearchPerformanceSummary(
            { days: SEARCH_ACTIVITY_WINDOW_DAYS },
            { signal },
          ),
        catch: (error) => error,
      }).pipe(
        Effect.map((summary) => {
          this.setState({ summary });
          if (summary.user.speedTrends == null) {
            this.captureLoadError(
              new Error("Search speed trends missing from the summary"),
              "settings-activity-load-speed-trends",
            );
          }
        }),
        Effect.tapError((error) =>
          Effect.sync(() =>
            this.captureLoadError(error, "settings-activity-load-summary"),
          ),
        ),
      ),
    );
  };

  loadMoreRecentSearches = async (): Promise<void> => {
    const { searchPerformance } = this.deps.bgModules;
    const loaded = this.state.recentSearches;
    await this.executeTask("loadRecentSearches", () =>
      Effect.tryPromise({
        // One entry more than a page tells whether a further page exists.
        try: (signal) =>
          searchPerformance.getMyRecentSearches(
            {
              limit: RECENT_SEARCHES_PAGE_SIZE + 1,
              before: loaded.at(-1)?.searchedAt,
            },
            { signal },
          ),
        catch: (error) => error,
      }).pipe(
        Effect.map((entries) =>
          this.setState({
            recentSearches: [
              ...loaded,
              ...entries.slice(0, RECENT_SEARCHES_PAGE_SIZE),
            ],
            hasMoreRecentSearches: entries.length > RECENT_SEARCHES_PAGE_SIZE,
          }),
        ),
        Effect.tapError((error) =>
          Effect.sync(() =>
            this.captureLoadError(
              error,
              "settings-activity-load-recent-searches",
            ),
          ),
        ),
      ),
    );
  };

  private captureLoadError(error: unknown, context: string): void {
    this.deps.bgModules.errorHandling.events.emitDetached({
      type: "captureError",
      error,
      options: { context, errorClass: "yellow" },
    });
  }
}
