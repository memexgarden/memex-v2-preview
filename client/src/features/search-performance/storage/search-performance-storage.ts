import type { ClientStorageModuleDeps } from '@app/common/storage/types'
import type {
    RecentSearchEntry,
    SearchPerformanceEvent,
    SearchPerformanceSummary,
} from '@app/common/features/search/performance-types'

export class SearchPerformanceStorage {
    constructor(private readonly deps: ClientStorageModuleDeps) {}

    async recordSearchPerformanceEvents(params: {
        events: SearchPerformanceEvent[]
        accessToken: string
    }): Promise<void> {
        const { error } = await this.deps.storage
            .rpc('record_search_performance_events', {
                p_events: params.events,
            })
            .setHeader('Authorization', `Bearer ${params.accessToken}`)
        if (error) throw error
    }

    async getMySearchPerformanceSummary(params: {
        days: number
    }): Promise<SearchPerformanceSummary> {
        const { data, error } = await this.deps.storage.rpc(
            'get_my_search_performance_summary',
            { p_days: params.days },
        )
        if (error) throw error
        return data as SearchPerformanceSummary
    }

    async getMyRecentSearches(params: {
        limit: number
        before?: string
    }): Promise<RecentSearchEntry[]> {
        const { data, error } = await this.deps.storage.rpc(
            'get_my_recent_searches',
            { p_limit: params.limit, p_before: params.before },
        )
        if (error) throw error
        return (data ?? []) as RecentSearchEntry[]
    }
}
