import { Effect } from "effect";
import { readDatabase } from "@app/common/features/core/storage/storage-read";
import type { ClientStorageModuleDeps } from "@app/common/features/core/database/types";
import type {
  RecentSearchEntry,
  SearchPerformanceEvent,
  SearchPerformanceSummary,
} from "@app/common/features/search-performance/types";

export class SearchPerformanceStorage {
  constructor(private readonly deps: ClientStorageModuleDeps) {}

  async recordSearchPerformanceEvents(params: {
    events: SearchPerformanceEvent[];
    accessToken: string;
  }): Promise<void> {
    const { error } = await this.deps.storage
      .rpc("record_search_performance_events", {
        p_events: params.events,
      })
      .setHeader("Authorization", `Bearer ${params.accessToken}`);
    if (error) throw error;
  }

  getMySearchPerformanceSummary(params: {
    days: number;
  }): Effect.Effect<SearchPerformanceSummary> {
    return readDatabase(() =>
      this.deps.storage.rpc("get_my_search_performance_summary", {
        p_days: params.days,
      }),
    ).pipe(Effect.map((data) => data as SearchPerformanceSummary));
  }

  getMyRecentSearches(params: {
    limit: number;
    before?: string;
  }): Effect.Effect<RecentSearchEntry[]> {
    return readDatabase(() =>
      this.deps.storage.rpc("get_my_recent_searches", {
        p_limit: params.limit,
        p_before: params.before,
      }),
    ).pipe(Effect.map((data) => (data ?? []) as RecentSearchEntry[]));
  }
}
