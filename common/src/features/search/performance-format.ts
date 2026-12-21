import type {
    SearchPerformanceDistribution,
    SearchPerformanceMode,
    SearchPerformanceTrigger,
} from './performance-types'

export const SEARCH_PERFORMANCE_MODE_LABELS: Record<
    SearchPerformanceMode,
    string
> = {
    text: 'Text',
    ai: 'AI',
    browse: 'Most recent',
}

export const SEARCH_PERFORMANCE_TRIGGER_LABELS: Record<
    SearchPerformanceTrigger,
    string
> = {
    submit: 'New search',
    'filter-change': 'Filter change',
    paginate: 'Next page',
    refresh: 'Refresh',
    'page-load': 'Page load',
}

/**
 * One label for each histogram bucket of
 * `SEARCH_PERFORMANCE_HISTOGRAM_BOUNDS_MS`; the last bucket is open.
 */
export const SEARCH_PERFORMANCE_BUCKET_LABELS = [
    '<250 ms',
    '250–500 ms',
    '0.5–1 s',
    '1–2 s',
    '2–4 s',
    '4–8 s',
    '8–16 s',
    '16 s+',
] as const

/**
 * Percent (one decimal) of the distribution's own records in each bucket, or
 * `null` without timed records.
 */
export function getSearchPerformanceBucketShares(
    distribution: SearchPerformanceDistribution | null | undefined,
): number[] | null {
    const histogram = distribution?.histogram
    if (
        !histogram ||
        histogram.length !== SEARCH_PERFORMANCE_BUCKET_LABELS.length
    ) {
        return null
    }
    const total = histogram.reduce((sum, count) => sum + count, 0)
    if (total === 0) {
        return null
    }
    return histogram.map((count) => Math.round((count / total) * 1000) / 10)
}

/** `820 ms` below a second, `1.4 s` below ten seconds, `12 s` above. */
export function formatSearchPerformanceDuration(ms: number): string {
    if (ms < 1000) {
        return `${Math.round(ms)} ms`
    }
    const seconds = ms / 1000
    return `${seconds.toLocaleString(undefined, {
        maximumFractionDigits: seconds < 10 ? 1 : 0,
    })} s`
}

export function formatSearchPerformancePercent(value: number): string {
    return `${value.toLocaleString(undefined, { maximumFractionDigits: 1 })}%`
}
