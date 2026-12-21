import {
    SEARCH_PERFORMANCE_MAX_DURATION_MS,
    type SearchPerformanceEvent,
    type SearchPerformanceFilterKind,
    type SearchPerformanceMode,
    type SearchPerformanceOutcome,
    type SearchPerformancePlatform,
    type SearchPerformanceTrigger,
    type SearchServerTiming,
} from '@app/common/features/search/performance-types'
import { getNativeHostEnvironment } from '@/features/ui-environment/host-environment'
import { areSearchContentTypeFiltersDefault } from './filter-scope-expression'
import type { SearchLogicState } from './logic'

export type TrackedSearchState = Pick<
    SearchLogicState,
    | 'query'
    | 'searchMode'
    | 'contentTypes'
    | 'excludedContentTypes'
    | 'selectedTagIds'
    | 'tagFilterMode'
    | 'startDate'
    | 'endDate'
    | 'relativeTimeRange'
    | 'selectedDomains'
    | 'selectedNamedEntityIds'
    | 'selectedViewId'
    | 'selectedViewScope'
    | 'selectedContentScope'
    | 'sortBy'
    | 'annotationHydrationState'
>

export type FilterValues = Record<SearchPerformanceFilterKind, string | null>

export type SearchRecord = {
    id: string
    occurredAt: string
    startedAt: number
    trigger: SearchPerformanceTrigger
    mode: SearchPerformanceMode
    platform: SearchPerformancePlatform
    surface: string | null
    pageOffset: number
    pageNumber: number
    isFiltered: boolean
    activeFilterKinds: SearchPerformanceFilterKind[]
    changedFilterKinds: SearchPerformanceFilterKind[]
    signal: AbortSignal
    stopTimers: () => void
    /** The results this request shows; a page's appended results. */
    resultIds: string[]
    pageWasHidden: boolean
    requestStartAt: number | null
    firstResultsAt: number | null
    isResultsCommitted: boolean
    resultsPaintedAt: number | null
    completeAt: number | null
    /** Set after the task that set the results, which starts their hydration. */
    watchesHydration: boolean
    isHydrationSettled: boolean
    hydratedPaintedAt: number | null
    server: SearchServerTiming | null
}

export function getResultOutcome(
    record: SearchRecord,
): SearchPerformanceOutcome {
    return record.resultIds.length > 0 ? 'success' : 'empty'
}

export function getSearchPerformancePlatform(
    browserPlatform: 'web' | 'extension',
): SearchPerformancePlatform {
    if (
        typeof window !== 'undefined' &&
        getNativeHostEnvironment(window) != null
    ) {
        return 'mobile'
    }
    return browserPlatform
}

/** Each active filter kind maps to a key of its value, an inactive one to null. */
export function getFilterValues(state: TrackedSearchState): FilterValues {
    const getListKey = (values: readonly string[]): string | null =>
        values.length > 0 ? [...values].sort().join(',') : null
    const hasViewScope =
        state.selectedViewId != null ||
        state.selectedViewScope != null ||
        state.selectedContentScope !== 'library'

    return {
        'content-type': getListKey(state.contentTypes),
        'excluded-content-type': areSearchContentTypeFiltersDefault({
            contentTypes: [],
            excludedContentTypes: state.excludedContentTypes,
        })
            ? null
            : getListKey(state.excludedContentTypes),
        tag:
            state.selectedTagIds.length > 0
                ? `${state.tagFilterMode}:${getListKey(state.selectedTagIds)}`
                : null,
        // A relative range keeps its name while its dates move with the clock.
        'time-range':
            state.relativeTimeRange !== 'all-time'
                ? state.relativeTimeRange
                : state.startDate != null || state.endDate != null
                  ? `${state.startDate ?? ''}..${state.endDate ?? ''}`
                  : null,
        domain: getListKey(state.selectedDomains),
        'named-entity': getListKey(state.selectedNamedEntityIds),
        view: hasViewScope
            ? JSON.stringify([
                  state.selectedViewId ?? null,
                  state.selectedViewScope ?? null,
                  state.selectedContentScope,
              ])
            : null,
        sort: state.sortBy ?? null,
    }
}

export function toSearchPerformanceEvent(
    record: SearchRecord,
    outcome: SearchPerformanceOutcome,
): SearchPerformanceEvent {
    const getDurationMs = (at: number | null): number | null => {
        if (at == null) {
            return null
        }
        const durationMs = Math.max(0, Math.round(at - record.startedAt))
        return durationMs <= SEARCH_PERFORMANCE_MAX_DURATION_MS
            ? durationMs
            : null
    }

    return {
        id: record.id,
        occurredAt: record.occurredAt,
        mode: record.mode,
        trigger: record.trigger,
        // Only a completed edge stream carries server timing. Without a
        // complete event, a query with text went to the edge function.
        path:
            record.completeAt != null
                ? record.server != null
                    ? 'edge-stream'
                    : 'direct-rpc'
                : record.mode !== 'browse'
                  ? 'edge-stream'
                  : 'direct-rpc',
        outcome,
        platform: record.platform,
        surface: record.surface,
        pageOffset: record.pageOffset,
        pageNumber: record.pageNumber,
        isFiltered: record.isFiltered,
        activeFilterKinds: record.activeFilterKinds,
        changedFilterKinds: record.changedFilterKinds,
        resultCount:
            record.firstResultsAt != null ? record.resultIds.length : null,
        pageWasHidden: record.pageWasHidden,
        requestStartMs: getDurationMs(record.requestStartAt),
        firstResultsMs: getDurationMs(record.firstResultsAt),
        resultsPaintedMs: getDurationMs(record.resultsPaintedAt),
        completeMs: getDurationMs(record.completeAt),
        // Notes that settled before the results' commit paint with it.
        hydratedPaintedMs: getDurationMs(
            record.hydratedPaintedAt != null && record.resultsPaintedAt != null
                ? Math.max(record.hydratedPaintedAt, record.resultsPaintedAt)
                : record.hydratedPaintedAt,
        ),
        server: record.server,
    }
}
