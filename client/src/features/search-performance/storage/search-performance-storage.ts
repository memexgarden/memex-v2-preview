import {
  readDatabase,
  type StorageReadOptions,
} from "@app/common/features/core/storage/storage-read";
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

  async getMySearchPerformanceSummary(
    params: {
      days: number;
    },
    read?: StorageReadOptions,
  ): Promise<SearchPerformanceSummary> {
    const data = await readDatabase(read, () =>
      this.deps.storage.rpc("get_my_search_performance_summary", {
        p_days: params.days,
      }),
    );
    return data as SearchPerformanceSummary;
  }

  async getMyRecentSearches(
    params: {
      limit: number;
      before?: string;
    },
    read?: StorageReadOptions,
  ): Promise<RecentSearchEntry[]> {
    const data = await readDatabase(read, () =>
      this.deps.storage.rpc("get_my_recent_searches", {
        p_limit: params.limit,
        p_before: params.before,
      }),
    );
    return (data ?? []) as RecentSearchEntry[];
  }
}
