import type { BackgroundModuleRemoteInterface } from '@/background-worker/common'
import type {
    RecentSearchEntry,
    SearchPerformanceEvent,
    SearchPerformanceSummary,
} from '@app/common/features/search/performance-types'

export type SearchPerformanceBackgroundEvent = { type: 'nothing' }

export interface SearchPerformanceBackgroundRemoteInterface extends BackgroundModuleRemoteInterface<SearchPerformanceBackgroundEvent> {
    /** Queues the record for the next batch and resolves at once. */
    recordSearchPerformanceEvent(event: SearchPerformanceEvent): Promise<void>
    getMySearchPerformanceSummary(params: {
        days: number
    }): Promise<SearchPerformanceSummary>
    /** Newest first; `before` is the ISO time of the last entry of the previous page. */
    getMyRecentSearches(params: {
        limit: number
        before?: string
    }): Promise<RecentSearchEntry[]>
}
