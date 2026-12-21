import type { SearchLogic } from './logic'
import { Logic } from '@app/common/features/core/logic/logic'
import type { ExtDependencies } from '@/types'
import {
    getLoadedGridCardHeightModel,
    loadGridCardHeightModel,
} from './prepaint-text-height'
import type {
    SearchResultsGridPaginationBatch,
    SearchResultsPaneViewLogic,
} from './search-results-pane-view-logic'
import type { SearchComponentInnerViewLogic } from './search-component-inner-view-logic'

type SearchGridColumnDropdownInputs = {
    viewMode: 'list' | 'grid'
    isDropdownAvailable: boolean
    isSurfaceActive: boolean
    flushSync: (update: () => void) => void
}

/** Opens and closes the grid column dropdown of the dashboard view-mode toggle. */
export class SearchGridColumnDropdownLogic extends Logic<
    {
        viewLogic: Pick<
            SearchComponentInnerViewLogic,
            'gridColumnAnchor' | 'state' | 'setIsGridColumnDropdownOpen'
        >
        searchLogic: Pick<SearchLogic, 'setViewMode'>
        initialInputs: SearchGridColumnDropdownInputs
    },
    Record<never, never>
> {
    private closeTimer: number | null = null
    private hasHoveredDropdown = false
    private isGridModeButtonHovered = false

    constructor(deps: {
        viewLogic: Pick<
            SearchComponentInnerViewLogic,
            'gridColumnAnchor' | 'state' | 'setIsGridColumnDropdownOpen'
        >
        searchLogic: Pick<SearchLogic, 'setViewMode'>
        initialInputs: SearchGridColumnDropdownInputs
    }) {
        super({ deps, initialState: {} })
    }

    protected onInputsChange(previous: SearchGridColumnDropdownInputs): void {
        const inputs = this.currentInputs
        if (
            (previous.viewMode !== inputs.viewMode ||
                previous.isDropdownAvailable !== inputs.isDropdownAvailable) &&
            !(inputs.viewMode === 'grid' && inputs.isDropdownAvailable)
        ) {
            this.close()
        }
        if (previous.isSurfaceActive && !inputs.isSurfaceActive) {
            this.clearCloseTimer()
            this.hasHoveredDropdown = false
        }
    }

    protected async onCleanup(): Promise<void> {
        this.clearCloseTimer()
    }

    clearCloseTimer = (): void => {
        if (this.closeTimer == null) {
            return
        }
        window.clearTimeout(this.closeTimer)
        this.closeTimer = null
    }

    close = (): void => {
        this.clearCloseTimer()
        this.hasHoveredDropdown = false
        this.deps.viewLogic.setIsGridColumnDropdownOpen(false)
    }

    private scheduleClose(): void {
        this.clearCloseTimer()
        this.closeTimer = window.setTimeout(() => {
            this.closeTimer = null
            if (!this.hasHoveredDropdown) {
                this.close()
            }
        }, 1000)
    }

    /** Pointer moves anywhere in the document while the dropdown is open. */
    handleDocumentPointerMove = (target: EventTarget | null): void => {
        if (!(target instanceof Element)) {
            return
        }
        const gridButton = this.deps.viewLogic.gridColumnAnchor.getElement()
        if (gridButton != null && gridButton.contains(target)) {
            this.clearCloseTimer()
            return
        }
        if (target.closest('[data-grid-column-dropdown]') != null) {
            this.hasHoveredDropdown = true
            this.clearCloseTimer()
            return
        }
        if (this.hasHoveredDropdown) {
            this.close()
        }
    }

    handleGridModeButtonMouseEnter = (): void => {
        this.isGridModeButtonHovered = true
        this.clearCloseTimer()
        if (this.currentInputs.viewMode === 'grid') {
            this.deps.viewLogic.setIsGridColumnDropdownOpen(true)
        }
    }

    handleGridModeButtonMouseLeave = (): void => {
        this.isGridModeButtonHovered = false
        if (
            this.currentInputs.viewMode === 'grid' &&
            this.deps.viewLogic.state.isGridColumnDropdownOpen
        ) {
            this.scheduleClose()
        }
    }

    handleGridModeButtonClick = (): void => {
        if (this.currentInputs.viewMode === 'grid') {
            this.currentInputs.flushSync(this.close)
            this.deps.searchLogic.setViewMode('list')
            return
        }
        this.deps.searchLogic.setViewMode('grid')
        if (this.isGridModeButtonHovered) {
            this.deps.viewLogic.setIsGridColumnDropdownOpen(true)
        }
    }
}

type SearchGridPaginationBatchInputs = {
    detectedBatch: SearchResultsGridPaginationBatch | null
    activeBatch: SearchResultsGridPaginationBatch | null
    shouldHoldActiveBatch: boolean
    resultVirtualListItemKeys: string[]
    isGrid: boolean
    layoutKey: string
    warmUpcomingGridHeights: () => void
}

const IDLE_WARM_TIMEOUT_MS = 300

/**
 * Remembers the batch of grid results that a load-more appended, so the pane
 * can hold it back only when items still require DOM measurement. Also
 * preloads the lightweight card height model chunk on boot and warms pretext
 * caches for upcoming items while the main thread is idle.
 */
export class SearchGridPaginationBatchLogic extends Logic<
    {
        paneLogic: Pick<
            SearchResultsPaneViewLogic,
            'state' | 'setGridPaginationPendingResultBatch'
        >
        errorHandling?: ExtDependencies['bgModules']['errorHandling']
        initialInputs: SearchGridPaginationBatchInputs
    },
    {
        isHeightModelReady: boolean
    }
> {
    private cancelPendingIdleWarm: (() => void) | null = null

    constructor(deps: {
        paneLogic: Pick<
            SearchResultsPaneViewLogic,
            'state' | 'setGridPaginationPendingResultBatch'
        >
        errorHandling?: ExtDependencies['bgModules']['errorHandling']
        initialInputs: SearchGridPaginationBatchInputs
    }) {
        super({
            deps,
            initialState: {
                isHeightModelReady: getLoadedGridCardHeightModel() != null,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.trackDetectedBatch()
        this.releaseActiveBatch()
        if (this.state.isHeightModelReady) {
            this.scheduleIdleHeightWarm()
            return
        }
        try {
            await loadGridCardHeightModel()
            if (this.signal.aborted) {
                return
            }
            this.setState({ isHeightModelReady: true })
            this.scheduleIdleHeightWarm()
        } catch (error) {
            if (!this.signal.aborted) {
                this.deps.errorHandling?.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'search-results:load-grid-card-height-model',
                        errorClass: 'yellow',
                    },
                })
            }
        }
    }

    protected onInputsChange(previous: SearchGridPaginationBatchInputs): void {
        this.trackDetectedBatch()
        const {
            activeBatch,
            shouldHoldActiveBatch,
            isGrid,
            layoutKey,
            resultVirtualListItemKeys,
        } = this.currentInputs
        if (
            previous.activeBatch?.batchKey !== activeBatch?.batchKey ||
            previous.activeBatch?.startIndex !== activeBatch?.startIndex ||
            previous.shouldHoldActiveBatch !== shouldHoldActiveBatch
        ) {
            this.releaseActiveBatch()
        }
        if (
            this.state.isHeightModelReady &&
            isGrid &&
            (previous.layoutKey !== layoutKey ||
                previous.isGrid !== isGrid ||
                previous.resultVirtualListItemKeys.length !==
                    resultVirtualListItemKeys.length)
        ) {
            this.scheduleIdleHeightWarm()
        }
    }

    protected async onCleanup(): Promise<void> {
        this.clearPendingIdleWarm()
    }

    private clearPendingIdleWarm(): void {
        this.cancelPendingIdleWarm?.()
        this.cancelPendingIdleWarm = null
    }

    private scheduleIdleHeightWarm(): void {
        this.clearPendingIdleWarm()
        if (!this.currentInputs.isGrid || typeof window === 'undefined') {
            return
        }
        const run = () => {
            this.cancelPendingIdleWarm = null
            if (this.signal.aborted || !this.currentInputs.isGrid) {
                return
            }
            this.currentInputs.warmUpcomingGridHeights()
        }
        if (typeof window.requestIdleCallback === 'function') {
            const handle = window.requestIdleCallback(run, {
                timeout: IDLE_WARM_TIMEOUT_MS,
            })
            this.cancelPendingIdleWarm = () => window.cancelIdleCallback(handle)
            return
        }
        const timeoutId = window.setTimeout(run, 100)
        this.cancelPendingIdleWarm = () => window.clearTimeout(timeoutId)
    }

    private get pendingBatch(): SearchResultsGridPaginationBatch | null {
        return this.deps.paneLogic.state.gridPaginationPendingResultBatch
    }

    private doesBatchMatchResults(
        batch: SearchResultsGridPaginationBatch,
    ): boolean {
        const keys = this.currentInputs.resultVirtualListItemKeys
        return batch.itemKeys.every(
            (key, index) => keys[batch.startIndex + index] === key,
        )
    }

    /** Keeps a newly detected batch only while items still need offscreen measurement, and forgets one that no longer matches. */
    private trackDetectedBatch(): void {
        const { detectedBatch, shouldHoldActiveBatch } = this.currentInputs
        const current = this.pendingBatch
        if (detectedBatch != null) {
            if (!shouldHoldActiveBatch) {
                if (current != null) {
                    this.deps.paneLogic.setGridPaginationPendingResultBatch(
                        null,
                    )
                }
                return
            }
            if (
                current?.batchKey === detectedBatch.batchKey &&
                current.startIndex === detectedBatch.startIndex
            ) {
                return
            }
            this.deps.paneLogic.setGridPaginationPendingResultBatch(
                detectedBatch,
            )
            return
        }
        if (current == null || this.doesBatchMatchResults(current)) {
            return
        }
        this.deps.paneLogic.setGridPaginationPendingResultBatch(null)
    }

    private releaseActiveBatch(): void {
        const { activeBatch, shouldHoldActiveBatch } = this.currentInputs
        if (activeBatch == null || shouldHoldActiveBatch) {
            return
        }
        const current = this.pendingBatch
        if (
            current?.batchKey === activeBatch.batchKey &&
            current.startIndex === activeBatch.startIndex
        ) {
            this.deps.paneLogic.setGridPaginationPendingResultBatch(null)
        }
    }
}
