/**
 * Search performance telemetry. The client sends one record per search action
 * the user starts. The server's timing summary arrives on the stream-search
 * `complete` event and is attached to that record, so each search is one row.
 */

export const SEARCH_PERFORMANCE_MODES = ['text', 'ai', 'browse'] as const
/** `browse`: no query text (most recent, or filters only). */
export type SearchPerformanceMode = (typeof SEARCH_PERFORMANCE_MODES)[number]

export const SEARCH_PERFORMANCE_TRIGGERS = [
    'submit',
    'filter-change',
    'paginate',
    'refresh',
    'page-load',
] as const
export type SearchPerformanceTrigger =
    (typeof SEARCH_PERFORMANCE_TRIGGERS)[number]

export const SEARCH_PERFORMANCE_PATHS = [
    'edge-stream',
    'direct-rpc',
    'local-cache',
] as const
export type SearchPerformancePath = (typeof SEARCH_PERFORMANCE_PATHS)[number]

/**
 * `superseded`: a newer search replaced it before it finished.
 * `abandoned`: the search surface closed before it finished.
 */
export const SEARCH_PERFORMANCE_OUTCOMES = [
    'success',
    'empty',
    'error',
    'superseded',
    'abandoned',
] as const
export type SearchPerformanceOutcome =
    (typeof SEARCH_PERFORMANCE_OUTCOMES)[number]

export const SEARCH_PERFORMANCE_FILTER_KINDS = [
    'content-type',
    'excluded-content-type',
    'tag',
    'time-range',
    'domain',
    'named-entity',
    'view',
    'sort',
] as const
export type SearchPerformanceFilterKind =
    (typeof SEARCH_PERFORMANCE_FILTER_KINDS)[number]

export const SEARCH_PERFORMANCE_PLATFORMS = [
    'web',
    'extension',
    'mobile',
] as const
export type SearchPerformancePlatform =
    (typeof SEARCH_PERFORMANCE_PLATFORMS)[number]

/**
 * Upper bounds in milliseconds of the histogram buckets. A histogram has one
 * more bucket than bounds: the last one is open (16 s and slower).
 */
export const SEARCH_PERFORMANCE_HISTOGRAM_BOUNDS_MS = [
    250, 500, 1000, 2000, 4000, 8000, 16000,
] as const

/** Longest duration accepted in a record (10 minutes). */
export const SEARCH_PERFORMANCE_MAX_DURATION_MS = 600_000

/** Server timing summary attached to stream-search `complete` events when recorded. */
export type SearchServerTiming = {
    /** Region that ran the function (`MEMEX_REGION`), when known. */
    functionRegion: string | null
    /** The first request served by this function instance. */
    coldStart: boolean
    /** The page was answered from a stored search session. */
    sessionReused: boolean
    sessionSource?: 'memory' | 'rebuilt' | 'none'
    sessionMs?: number
    /** Function handler start until the search output was ready. */
    totalMs: number
    preparationMs?: number
    rewriteMs?: number
    classificationMs?: number
    namedEntityMs?: number
    embeddingMs?: number
    retrievalMs?: number
    rerankMs?: number
    hydrationMs?: number
}

/**
 * One search action as the client records it. Durations are milliseconds from
 * the user's action, measured on one clock in the page; `null` when the
 * milestone was not reached.
 */
export type SearchPerformanceEvent = {
    /** The `searchRequestId` sent with the request (UUID). */
    id: string
    /** ISO time of the user's action. */
    occurredAt: string
    mode: SearchPerformanceMode
    trigger: SearchPerformanceTrigger
    path: SearchPerformancePath
    outcome: SearchPerformanceOutcome
    platform: SearchPerformancePlatform
    /** The UI that ran the search, for example `dashboard` or `sidebar`. */
    surface: string | null
    pageOffset: number
    pageNumber?: number
    /**
     * An unchanged text or AI query narrowed by filters, or a search without
     * query text that has filters.
     */
    isFiltered: boolean
    activeFilterKinds: SearchPerformanceFilterKind[]
    /** Filter kinds that changed since the previous search of the surface. */
    changedFilterKinds: SearchPerformanceFilterKind[]
    resultCount: number | null
    /**
     * The page was hidden at some point before the results were painted.
     * Paint times of hidden pages are not comparable and stay out of the
     * distributions.
     */
    pageWasHidden: boolean
    /** Action until the request was sent (debounce and client preparation). */
    requestStartMs: number | null
    /** Action until the results reached the page. */
    firstResultsMs: number | null
    /** Action until the results were painted. The headline duration. */
    resultsPaintedMs: number | null
    /** Action until the response stream finished. */
    completeMs: number | null
    /** Action until notes and annotations of the results were painted too. */
    hydratedPaintedMs: number | null
    server: SearchServerTiming | null
}

/**
 * Distribution of `resultsPaintedMs` over records with outcome `success` or
 * `empty` and `pageWasHidden = false`. `histogram` has
 * `SEARCH_PERFORMANCE_HISTOGRAM_BOUNDS_MS.length + 1` counts.
 */
export type SearchPerformanceDistribution = {
    count: number
    p50Ms: number | null
    p75Ms: number | null
    p90Ms: number | null
    p95Ms: number | null
    histogram: number[]
}

/**
 * Searches made, as counted from `user_query_events` (text and AI searches
 * since that table exists). Rows of one user with the same normalised query
 * and type form one search while each row follows the previous one within
 * 10 minutes, so filter changes and pages of a query count once.
 */
export type SearchQueryHistoryCounts = {
    rawEventCount: number
    deduplicatedCount: number
    deduplicatedCountsByMode: { text: number; ai: number }
    firstSearchAt: string | null
}

export const SEARCH_PERFORMANCE_SPEED_ACTIONS = [
    'page1',
    'page2',
    'filters',
] as const
export type SearchPerformanceSpeedAction =
    (typeof SEARCH_PERFORMANCE_SPEED_ACTIONS)[number]

export const SEARCH_PERFORMANCE_SPEED_PERIODS = [
    '24h',
    'days',
    'weeks',
] as const
export type SearchPerformanceSpeedPeriod =
    (typeof SEARCH_PERFORMANCE_SPEED_PERIODS)[number]

export type SearchPerformanceSpeedTrends = {
    weeks: string[]
    /** UTC days of the last 30 days up to today; missing in payloads from before 2026-11-29. */
    days?: string[]
    /** Starts (`YYYY-MM-DDTHH:MM:00Z`) of the 10-minute UTC slots of the last 24 hours up to now; missing in payloads from before 2026-12-02. */
    slots?: string[]
    today?: string
    byMode: Partial<
        Record<
            SearchPerformanceMode,
            Partial<
                Record<
                    SearchPerformanceSpeedAction,
                    {
                        distribution: SearchPerformanceDistribution | null
                        weeklyMedians: Record<string, number>
                        dailyMedians?: Record<string, number>
                        /** 10th and 90th percentile of each week, day and slot; missing in payloads from before 2026-12-02. */
                        weeklyRanges?: Record<string, [number, number]>
                        dailyRanges?: Record<string, [number, number]>
                        slotMedians?: Record<string, number>
                        slotRanges?: Record<string, [number, number]>
                        /** One user's measured searches of the last 24 hours as `[occurredAt, ms]`, oldest first; never in the global snapshot. */
                        searches?: Array<[string, number]>
                        todayMedianMs?: number | null
                    }
                >
            >
        >
    >
}

export type SearchPerformanceGlobalSnapshot = {
    computedAt: string
    windowDays: number
    userCount: number
    overall: SearchPerformanceDistribution
    byMode: Record<SearchPerformanceMode, SearchPerformanceDistribution>
    speedTrends?: SearchPerformanceSpeedTrends
    /** Distribution of each user's median `resultsPaintedMs`. */
    userMedians: SearchPerformanceDistribution
    savedItems: {
        totalCount: number
        /** Users with an active day in the window. */
        activeUserCount: number
        medianPerActiveUser: number
        /**
         * 101 values: the 0th to 100th percentile of saved items per active
         * user. Empty when the window has no active user.
         */
        percentiles: number[]
    }
}

/** What `get_my_search_performance_summary` returns. */
export type SearchPerformanceSummary = {
    windowDays: number
    /** First telemetry record of the user, any time. */
    trackedSince: string | null
    user: {
        /** Records with outcome `success`, `empty` or `error` in the window. */
        searchCount: number
        countsByMode: Record<SearchPerformanceMode, number>
        countsByTrigger: Record<SearchPerformanceTrigger, number>
        overall: SearchPerformanceDistribution
        byMode: Record<SearchPerformanceMode, SearchPerformanceDistribution>
        speedTrends?: SearchPerformanceSpeedTrends
    }
    /** `null` until the first nightly snapshot exists. */
    global: SearchPerformanceGlobalSnapshot | null
    queryHistory: SearchQueryHistoryCounts
    savedItems: {
        /** Library items of the user, excluding highlights (`selector`). */
        userCount: number
        /**
         * Share (0 to 100) of active users with fewer saved items, from the
         * latest global snapshot; `null` without one.
         */
        userPercentile: number | null
    }
}

/** One deduplicated text or AI search of the user, newest first. */
export type RecentSearchEntry = {
    /** Id of the first `user_query_events` row of the search. */
    id: string
    query: string
    mode: 'text' | 'ai'
    searchedAt: string
    lastActivityAt: string
    /** Rows folded into this search after the first (filters, pages). */
    refinementCount: number
    resultCount: number | null
    /** From the telemetry record of the first request, when linked. */
    resultsPaintedMs: number | null
}
