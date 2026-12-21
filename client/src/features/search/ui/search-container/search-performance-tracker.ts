import {
    SEARCH_PERFORMANCE_FILTER_KINDS,
    SEARCH_PERFORMANCE_MAX_DURATION_MS,
    type SearchPerformanceEvent,
    type SearchPerformanceFilterKind,
    type SearchPerformanceMode,
    type SearchPerformanceOutcome,
    type SearchPerformancePlatform,
    type SearchPerformanceTrigger,
    type SearchServerTiming,
} from '@app/common/features/search/performance-types'
import { generateUUID } from '@app/common/utils/generate-uuid'
import type { SearchLogicProps, SearchLogicState } from './logic'
import { waitForNextPaint } from '@/utils/wait-for-next-paint'
import {
    getFilterValues,
    getResultOutcome,
    getSearchPerformancePlatform,
    toSearchPerformanceEvent,
    type FilterValues,
    type SearchRecord,
    type TrackedSearchState,
} from './search-performance-tracker-helpers'

/**
 * A noted action older than this did not start the search (a filter change
 * searches after a debounce and a paint).
 */
const PENDING_ACTION_MAX_AGE_MS = 30_000
/** A key event's time is used only when it is this recent. */
const MAX_KEY_EVENT_AGE_MS = 1_000

type TrackedSearchInputs = Pick<
    SearchLogicProps,
    | 'displayContext'
    | 'contentEntitySet'
    | 'sharedSearchScope'
    | 'sharedSearchToken'
    | 'twitterBotDashboardViewer'
    | 'globalState'
>

/** What the results pane committed in its deferred render. */
export type CommittedSearchResults = {
    /** Result entities, pending entries and promo items. */
    results: readonly object[]
    loadState: SearchLogicState['loadState']
    loadMoreState: SearchLogicState['loadMoreState']
    /** A skeleton stands in for the results until the card code has loaded. */
    isHoldingResults: boolean
}

export interface SearchPerformanceTrackerDeps {
    enabled: boolean
    browserPlatform: Extract<SearchPerformancePlatform, 'web' | 'extension'>
    getState: () => TrackedSearchState
    getInputs: () => TrackedSearchInputs
    /** The owner's current signal: its abort ends the records it started. */
    getSignal: () => AbortSignal
    subscribe: (listener: () => void) => () => void
    /** Hands a finished record over. Must not block. */
    send: (event: SearchPerformanceEvent) => void
}

/**
 * Measures each search of one search surface on the page's clock, from the
 * user's action to the painted results and their painted notes, and sends
 * one record per search. It sets no state and adds no await to a search.
 */
export class SearchPerformanceTracker {
    private readonly records = new Map<string, SearchRecord>()
    private pendingAction: {
        trigger: SearchPerformanceTrigger
        at: number
    } | null = null
    private previousFilterValues: FilterValues | null = null
    private pagination: { searchId: number; pageNumber: number } | null = null
    private unsubscribeFromState: (() => void) | null = null
    private isWatchingVisibility = false
    private committed: CommittedSearchResults | null = null
    private committedIds: {
        results: readonly object[]
        ids: ReadonlySet<string>
        realResultCount: number
    } | null = null

    constructor(private readonly deps: SearchPerformanceTrackerDeps) {}

    /** Enter starts its search in the same task, so the note lasts that task. */
    noteSubmitKey(eventTimeStamp: number | undefined): void {
        const now = performance.now()
        const action = {
            trigger: 'submit' as const,
            at:
                eventTimeStamp != null &&
                eventTimeStamp > 0 &&
                eventTimeStamp <= now &&
                now - eventTimeStamp <= MAX_KEY_EVENT_AGE_MS
                    ? eventTimeStamp
                    : now,
        }
        this.pendingAction = action
        queueMicrotask(() => {
            if (this.pendingAction === action) {
                this.pendingAction = null
            }
        })
    }

    noteFilterChange(): void {
        this.pendingAction = {
            trigger: 'filter-change',
            at: performance.now(),
        }
    }

    /**
     * Starts the record of a search that replaces the results and ends the
     * records of earlier searches. Returns null for a search that is not
     * tracked.
     */
    startSearch(trigger: SearchPerformanceTrigger): string | null {
        this.endAllRecords()
        const now = performance.now()
        const action = this.pendingAction
        this.pendingAction = null
        if (!this.isTracked()) {
            return null
        }

        const state = this.deps.getState()
        const filterValues = getFilterValues(state)
        const previousFilterValues = this.previousFilterValues
        this.previousFilterValues = filterValues
        return this.createRecord({
            trigger,
            startedAt:
                action != null &&
                action.trigger === trigger &&
                now - action.at <= PENDING_ACTION_MAX_AGE_MS
                    ? action.at
                    : now,
            pageOffset: 0,
            pageNumber: 1,
            state,
            filterValues,
            changedFilterKinds:
                previousFilterValues == null
                    ? []
                    : SEARCH_PERFORMANCE_FILTER_KINDS.filter(
                          (kind) =>
                              filterValues[kind] !== previousFilterValues[kind],
                      ),
        })
    }

    /** Starts the record of a page appended to the current results. */
    startPage(pageOffset: number, searchId: number): string | null {
        if (!this.isTracked()) {
            return null
        }
        const state = this.deps.getState()
        const pageNumber =
            this.pagination?.searchId === searchId
                ? this.pagination.pageNumber + 1
                : 2
        this.pagination = { searchId, pageNumber }
        return this.createRecord({
            trigger: 'paginate',
            startedAt: performance.now(),
            pageOffset,
            pageNumber,
            state,
            filterValues: getFilterValues(state),
            changedFilterKinds: [],
        })
    }

    /** Drops the record of a search that sent no request. */
    discardSearch(id: string | null | undefined): void {
        const record = this.getRecord(id)
        if (record != null) {
            this.removeRecord(record)
        }
    }

    /**
     * Request params that link the server's query event to the record. A page
     * load sends none: its request must stay identical to the one that the
     * dashboard boot script sent ahead.
     */
    getRequestParams(id: string | null | undefined): {
        searchRequestId?: string
    } {
        const record = this.getRecord(id)
        return record != null && record.trigger !== 'page-load'
            ? { searchRequestId: record.id }
            : {}
    }

    markRequestStart(id: string | null | undefined): void {
        const record = this.getRecord(id)
        if (record != null && record.requestStartAt == null) {
            record.requestStartAt = performance.now()
        }
    }

    /** The request's results are in the state. A page adds its results. */
    markResults(
        id: string | null | undefined,
        results: ReadonlyArray<{ id: string }>,
    ): void {
        const record = this.getRecord(id)
        if (record == null) {
            return
        }
        const resultIds = results.map((result) => result.id)
        record.resultIds =
            record.trigger === 'paginate'
                ? [...record.resultIds, ...resultIds]
                : resultIds
        if (record.firstResultsAt != null) {
            return
        }

        record.firstResultsAt = performance.now()
        this.checkResultsCommitted()
        // Until the results' own hydration has started, a settled hydration
        // state still belongs to the results shown before.
        queueMicrotask(() => {
            if (this.records.get(record.id) !== record) {
                return
            }
            record.watchesHydration = true
            this.checkHydration()
        })
        if (this.unsubscribeFromState == null) {
            this.unsubscribeFromState = this.deps.subscribe(() =>
                this.checkHydration(),
            )
        }
    }

    markComplete(
        id: string | null | undefined,
        serverTiming: SearchServerTiming | undefined,
    ): void {
        const record = this.getRecord(id)
        if (record == null) {
            return
        }
        if (record.completeAt == null) {
            record.completeAt = performance.now()
        }
        record.server = serverTiming ?? null
        // A stream without results shows an empty list when it completes.
        if (record.firstResultsAt == null) {
            this.markResults(id, [])
        }
        this.endIfFinished(record)
    }

    markError(id: string | null | undefined): void {
        const record = this.getRecord(id)
        if (record != null) {
            this.endRecord(record, 'error')
        }
    }

    /**
     * The results pane committed a deferred render. A record's results count
     * as painted at the next paint after the commit that shows them.
     */
    reportCommittedResults(committed: CommittedSearchResults): void {
        this.committed = committed
        this.checkResultsCommitted()
    }

    private getRecord(id: string | null | undefined): SearchRecord | undefined {
        return id == null ? undefined : this.records.get(id)
    }

    private isTracked(): boolean {
        if (!this.deps.enabled) {
            return false
        }
        const inputs = this.deps.getInputs()
        // The session is unknown (null) while the app boots. The background
        // module drops the records of sessions without a signed-in user. A
        // content set (notes list, import) shows given items, not a search.
        return (
            inputs.globalState.hasAuthSession !== false &&
            inputs.contentEntitySet == null &&
            inputs.sharedSearchScope == null &&
            !inputs.sharedSearchToken?.trim() &&
            inputs.twitterBotDashboardViewer?.requestedTid == null
        )
    }

    private createRecord(params: {
        trigger: SearchPerformanceTrigger
        startedAt: number
        pageOffset: number
        pageNumber: number
        state: TrackedSearchState
        filterValues: FilterValues
        changedFilterKinds: SearchPerformanceFilterKind[]
    }): string {
        const mode: SearchPerformanceMode =
            params.state.query.trim().length === 0
                ? 'browse'
                : params.state.searchMode === 'lexical'
                  ? 'text'
                  : 'ai'
        const activeFilterKinds = SEARCH_PERFORMANCE_FILTER_KINDS.filter(
            (kind) => params.filterValues[kind] != null,
        )
        const signal = this.deps.getSignal()
        const record: SearchRecord = {
            id: generateUUID(),
            occurredAt: new Date(
                Date.now() - (performance.now() - params.startedAt),
            ).toISOString(),
            startedAt: params.startedAt,
            trigger: params.trigger,
            mode,
            platform: getSearchPerformancePlatform(this.deps.browserPlatform),
            surface: this.deps.getInputs().displayContext ?? null,
            pageOffset: params.pageOffset,
            pageNumber: params.pageNumber,
            isFiltered:
                mode === 'browse'
                    ? activeFilterKinds.length > 0
                    : params.trigger === 'filter-change',
            activeFilterKinds,
            changedFilterKinds: params.changedFilterKinds,
            signal,
            stopTimers: () => undefined,
            resultIds: [],
            pageWasHidden:
                typeof document !== 'undefined' &&
                document.visibilityState === 'hidden',
            requestStartAt: null,
            firstResultsAt: null,
            isResultsCommitted: false,
            resultsPaintedAt: null,
            completeAt: null,
            watchesHydration: false,
            isHydrationSettled: false,
            hydratedPaintedAt: null,
            server: null,
        }
        // A closed surface or the time limit ends a record like a newer
        // search: painted results count, unpainted ones are abandoned.
        const endUnfinished = () =>
            this.endRecord(
                record,
                record.resultsPaintedAt != null
                    ? getResultOutcome(record)
                    : 'abandoned',
            )
        const maxDurationTimer = setTimeout(
            endUnfinished,
            Math.max(
                0,
                SEARCH_PERFORMANCE_MAX_DURATION_MS -
                    (performance.now() - params.startedAt),
            ),
        )
        signal.addEventListener('abort', endUnfinished, { once: true })
        record.stopTimers = () => {
            clearTimeout(maxDurationTimer)
            signal.removeEventListener('abort', endUnfinished)
        }
        this.records.set(record.id, record)
        if (!this.isWatchingVisibility && typeof document !== 'undefined') {
            document.addEventListener(
                'visibilitychange',
                this.handleVisibilityChange,
            )
            this.isWatchingVisibility = true
        }
        return record.id
    }

    private readonly handleVisibilityChange = (): void => {
        if (document.visibilityState !== 'hidden') {
            return
        }
        for (const record of this.records.values()) {
            if (record.resultsPaintedAt == null) {
                record.pageWasHidden = true
            }
        }
    }

    private checkResultsCommitted(): void {
        const committed = this.committed
        if (committed == null) {
            return
        }
        for (const record of this.records.values()) {
            if (
                record.firstResultsAt == null ||
                record.isResultsCommitted ||
                !this.isShownInCommit(record, committed)
            ) {
                continue
            }
            record.isResultsCommitted = true
            this.afterNextPaint(record, () => {
                record.resultsPaintedAt = performance.now()
            })
        }
    }

    /**
     * The pane shows the results of a search once its load state is
     * `success` and the card code has loaded, and a page once the page has
     * loaded. Ids tell this request's results from the ones shown before.
     */
    private isShownInCommit(
        record: SearchRecord,
        committed: CommittedSearchResults,
    ): boolean {
        const isPage = record.trigger === 'paginate'
        if (
            committed.isHoldingResults ||
            (isPage
                ? committed.loadMoreState === 'running'
                : committed.loadState !== 'success')
        ) {
            return false
        }
        const { ids, realResultCount } = this.getCommittedIds(committed)
        if (record.resultIds.length === 0) {
            return isPage || realResultCount === 0
        }
        return record.resultIds.some((id) => ids.has(id))
    }

    private getCommittedIds(committed: CommittedSearchResults): {
        ids: ReadonlySet<string>
        realResultCount: number
    } {
        if (this.committedIds?.results !== committed.results) {
            const ids = new Set<string>()
            let realResultCount = 0
            for (const item of committed.results) {
                if (!('id' in item) || typeof item.id !== 'string') {
                    continue
                }
                ids.add(item.id)
                if (!('isFake' in item) || item.isFake !== true) {
                    realResultCount += 1
                }
            }
            this.committedIds = {
                results: committed.results,
                ids,
                realResultCount,
            }
        }
        return this.committedIds
    }

    private checkHydration(): void {
        const { annotationHydrationState } = this.deps.getState()
        const isSettled =
            annotationHydrationState === 'success' ||
            annotationHydrationState === 'partial-error'
        let isAnyRecordWaiting = false
        for (const record of this.records.values()) {
            if (record.firstResultsAt == null || record.isHydrationSettled) {
                continue
            }
            if (!record.watchesHydration || !isSettled) {
                isAnyRecordWaiting = true
                continue
            }
            record.isHydrationSettled = true
            this.afterNextPaint(record, () => {
                record.hydratedPaintedAt = performance.now()
            })
        }
        if (!isAnyRecordWaiting) {
            this.unsubscribeFromState?.()
            this.unsubscribeFromState = null
        }
    }

    private afterNextPaint(record: SearchRecord, onPaint: () => void): void {
        void waitForNextPaint(record.signal).then(() => {
            if (
                record.signal.aborted ||
                this.records.get(record.id) !== record
            ) {
                return
            }
            onPaint()
            this.endIfFinished(record)
        })
    }

    /**
     * Results and notes are painted, and the stream completed: the server's
     * timing arrives with its last event, after the results.
     */
    private endIfFinished(record: SearchRecord): void {
        if (
            record.resultsPaintedAt != null &&
            record.hydratedPaintedAt != null &&
            record.completeAt != null
        ) {
            this.endRecord(record, getResultOutcome(record))
        }
    }

    private endAllRecords(): void {
        for (const record of Array.from(this.records.values())) {
            this.endRecord(
                record,
                record.resultsPaintedAt != null
                    ? getResultOutcome(record)
                    : 'superseded',
            )
        }
    }

    private endRecord(
        record: SearchRecord,
        outcome: SearchPerformanceOutcome,
    ): void {
        if (this.records.get(record.id) !== record) {
            return
        }
        this.removeRecord(record)
        const event = toSearchPerformanceEvent(record, outcome)
        // A later task, so that a new search's own work runs first.
        setTimeout(() => this.deps.send(event), 0)
    }

    private removeRecord(record: SearchRecord): void {
        this.records.delete(record.id)
        record.stopTimers()
        if (this.records.size > 0) {
            return
        }
        this.unsubscribeFromState?.()
        this.unsubscribeFromState = null
        if (this.isWatchingVisibility) {
            document.removeEventListener(
                'visibilitychange',
                this.handleVisibilityChange,
            )
            this.isWatchingVisibility = false
        }
    }
}
