import { Logic, type TaskState } from '@app/common/features/core/logic/logic'
import type { SearchResultEntity } from './logic'
import type { ResultCardHeightChangeHandler } from '../result-cards'
import { GridRearrangeAnimator } from './grid-rearrange-animator'
import { isMeasuredGridItemHeight } from './results-virtual-layout-model'
import type { ExtDependencies } from '@/types'
import {
    lazyMemexStaticContent,
    reportLazyLoadErrorOnce,
} from '@/ui-scripts/lazy-ui-modules'
import { waitForNextPaint } from '@/utils/wait-for-next-paint'
import { observeResize } from '@/features/core/logic/observe-resize'

type SearchResultCardsModule = typeof import('../result-cards')

export type VirtualResultItemRef = {
    shouldMeasure: boolean
    hasExpandedHeight?: boolean
    ref: (element: HTMLDivElement | null) => void
}

type SearchResultCardHeightMeasurementResources = {
    virtualResultItemElementRefsByKeyRef: {
        current: Map<string, VirtualResultItemRef>
    }
    resultVirtualizerRef: {
        current: {
            measureElement: (element: HTMLDivElement) => void
            indexFromElement: (element: HTMLDivElement) => number
            resizeItem: (index: number, size: number) => void
        }
    }
    virtualResultItemElementsByKeyRef: {
        current: Map<string, HTMLDivElement>
    }
    pendingVirtualResultItemMeasureFrameIdsRef: {
        current: Record<string, number>
    }
}

export type SearchResultsGridPaginationBatch = {
    batchKey: string
    startIndex: number
    items: Array<{
        kind: 'result'
        item: SearchResultEntity | unknown
        originalIndex: number
    }>
    itemKeys: string[]
}

type SearchResultsPaneViewInputs = {
    loadSearchResultCardsModule: () => Promise<SearchResultCardsModule>
    initialSearchResultCardsModule: SearchResultCardsModule | null
    navigableVisibleResultIds: string[]
    onVisibleResultIdsChange: (visibleResultIds: string[]) => void
    shouldUseHoverInteractions?: boolean
    onFocusResultIndex: (index: number) => void
    /** The shown results include a note or highlight card. */
    hasStaticDocumentResults: boolean
    /** A new result set is loading; the pane shows its skeleton. */
    isResultSetLoading: boolean
}

export class SearchResultsPaneViewLogic extends Logic<
    {
        bgModules: Pick<ExtDependencies['bgModules'], 'errorHandling'>
        initialInputs: SearchResultsPaneViewInputs
    },
    {
        searchResultCardsModule: SearchResultCardsModule | null
        loadResultCardsState: TaskState
        loadResultCardsError: string | null
        observedResultCardElement: HTMLDivElement | null
        resultCardWidthMeasurementKey: number
        gridPaginationPendingResultBatch: SearchResultsGridPaginationBatch | null
        gridPaginationMeasurementVersion: number
        isStaticDocumentContentReady: boolean
        loadStaticDocumentContentState: TaskState
        loadStaticDocumentContentError: string | null
        shouldHoldResultsForStaticDocumentContent: boolean
    }
> {
    private lastEmittedVisibleResultIds: {
        key: string
        callback: SearchResultsPaneViewInputs['onVisibleResultIdsChange']
    } | null = null
    private pendingResultHeightMeasurements = new Map<
        HTMLDivElement,
        () => void
    >()
    private hasShownResultCards = false

    constructor(deps: {
        bgModules: Pick<ExtDependencies['bgModules'], 'errorHandling'>
        initialInputs: SearchResultsPaneViewInputs
    }) {
        super({
            deps,
            initialState: {
                searchResultCardsModule:
                    deps.initialInputs.initialSearchResultCardsModule,
                loadResultCardsState: 'pristine',
                loadResultCardsError: null,
                observedResultCardElement: null,
                resultCardWidthMeasurementKey: 0,
                gridPaginationPendingResultBatch: null,
                gridPaginationMeasurementVersion: 0,
                isStaticDocumentContentReady:
                    lazyMemexStaticContent.getLoaded() != null,
                loadStaticDocumentContentState: 'pristine',
                loadStaticDocumentContentError: null,
                shouldHoldResultsForStaticDocumentContent: false,
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.registerCleanup(() => {
            this.pendingResultHeightMeasurements.forEach((stop) => stop())
            this.pendingResultHeightMeasurements.clear()
        })
        this.registerCleanup(() => {
            this.gridRearrange.reset()
        })
        this.emitVisibleResultIds()
        this.syncStaticDocumentContent()
        if (this.state.searchResultCardsModule != null) {
            return
        }
        // A failed load keeps the cards from rendering; the pane shows the
        // error in place of the results, and the error system records it.
        void this.executeTask('loadResultCards', async () => {
            try {
                const searchResultCardsModule =
                    await this.currentInputs.loadSearchResultCardsModule()
                if (this.signal.aborted) return
                this.setState({ searchResultCardsModule })
            } catch (error) {
                if (!this.signal.aborted) {
                    this.deps.bgModules.errorHandling.events.emitDetached({
                        type: 'captureError',
                        error,
                        options: {
                            context: 'search-results:load-result-cards',
                            errorClass: 'red',
                        },
                    })
                }
                throw error
            }
        })
    }

    protected onInputsChange(): void {
        this.emitVisibleResultIds()
        this.syncStaticDocumentContent()
    }

    /**
     * Starts loading the note and highlight renderer as soon as such results
     * arrive. A new result set waits for it, so its note cards show at their
     * final height; cards already on screen keep showing.
     */
    private syncStaticDocumentContent(): void {
        const { hasStaticDocumentResults, isResultSetLoading } =
            this.currentInputs
        if (isResultSetLoading) {
            this.hasShownResultCards = false
        }
        if (
            !this.state.isStaticDocumentContentReady &&
            lazyMemexStaticContent.getLoaded() != null
        ) {
            this.setState({ isStaticDocumentContentReady: true })
        }
        const needsStaticDocumentContent =
            hasStaticDocumentResults && !this.state.isStaticDocumentContentReady
        if (
            needsStaticDocumentContent &&
            this.state.loadStaticDocumentContentState === 'pristine'
        ) {
            void this.loadStaticDocumentContent()
        }
        const shouldHold =
            needsStaticDocumentContent &&
            !this.hasShownResultCards &&
            this.state.loadStaticDocumentContentState !== 'error'
        if (!shouldHold && !isResultSetLoading) {
            this.hasShownResultCards = true
        }
        if (
            shouldHold !== this.state.shouldHoldResultsForStaticDocumentContent
        ) {
            this.setState({
                shouldHoldResultsForStaticDocumentContent: shouldHold,
            })
        }
    }

    // A failed load releases the held cards: each card then shows the
    // failure, and the error system records it here.
    private async loadStaticDocumentContent(): Promise<void> {
        await this.executeTask('loadStaticDocumentContent', async () => {
            try {
                await lazyMemexStaticContent.load()
                if (this.signal.aborted) return
                this.setState({ isStaticDocumentContentReady: true })
            } catch (error) {
                if (!this.signal.aborted) {
                    reportLazyLoadErrorOnce(error, (cause) =>
                        this.deps.bgModules.errorHandling.events.emitDetached({
                            type: 'captureError',
                            error: cause,
                            options: {
                                context: 'search-results:load-static-content',
                                errorClass: 'yellow',
                            },
                        }),
                    )
                }
                throw error
            }
        })
        if (!this.signal.aborted) {
            this.syncStaticDocumentContent()
        }
    }

    /** Tells the parent which results keyboard navigation moves through. */
    private emitVisibleResultIds(): void {
        const { navigableVisibleResultIds, onVisibleResultIdsChange } =
            this.currentInputs
        const key = navigableVisibleResultIds.join('\0')
        if (
            this.lastEmittedVisibleResultIds?.key === key &&
            this.lastEmittedVisibleResultIds.callback ===
                onVisibleResultIdsChange
        ) {
            return
        }
        this.lastEmittedVisibleResultIds = {
            key,
            callback: onVisibleResultIdsChange,
        }
        onVisibleResultIdsChange(navigableVisibleResultIds)
    }

    /** Focuses a result card; a hover focuses it only on hover devices. */
    handleResultCardFocus = (index: number, event?: unknown): void => {
        if (event != null && !this.currentInputs.shouldUseHoverInteractions) {
            return
        }
        this.currentInputs.onFocusResultIndex(index)
    }

    setObservedResultCardElement = (
        observedResultCardElement: HTMLDivElement | null,
    ): void => {
        if (
            this.state.observedResultCardElement === observedResultCardElement
        ) {
            return
        }

        this.setState({ observedResultCardElement })
    }

    setResultCardWidthMeasurementKey = (
        resultCardWidthMeasurementKey: number,
    ): void => this.setState({ resultCardWidthMeasurementKey })

    setGridPaginationPendingResultBatch = (
        gridPaginationPendingResultBatch: SearchResultsGridPaginationBatch | null,
    ): void => {
        if (
            this.state.gridPaginationPendingResultBatch ===
            gridPaginationPendingResultBatch
        ) {
            return
        }

        this.setState({ gridPaginationPendingResultBatch })
    }

    incrementGridPaginationMeasurementVersion = (): void =>
        this.setState({
            gridPaginationMeasurementVersion:
                this.state.gridPaginationMeasurementVersion + 1,
        })

    /**
     * Stores the height a hidden grid pagination preload item measured. The
     * pane renders again only when this completes the held page: until then
     * the held page shows skeletons that do not read these heights.
     */
    recordGridPaginationPreloadItemHeight = (params: {
        measuredGridItemHeightsByKey: Record<
            string,
            { layoutKey: string; height: number }
        >
        layoutKey: string
        itemKey: string
        measuredHeight: number
        heldItemKeys: string[]
    }): void => {
        const { measuredGridItemHeightsByKey, layoutKey, itemKey } = params
        const currentMeasurement = measuredGridItemHeightsByKey[itemKey]
        if (
            currentMeasurement != null &&
            currentMeasurement.layoutKey === layoutKey &&
            currentMeasurement.height === params.measuredHeight
        ) {
            return
        }
        const isHeldPageMeasured = () =>
            params.heldItemKeys.every((key) =>
                isMeasuredGridItemHeight(
                    measuredGridItemHeightsByKey[key],
                    layoutKey,
                ),
            )
        const wasHeldPageMeasured = isHeldPageMeasured()
        measuredGridItemHeightsByKey[itemKey] = {
            layoutKey,
            height: params.measuredHeight,
        }
        if (!wasHeldPageMeasured && isHeldPageMeasured()) {
            this.incrementGridPaginationMeasurementVersion()
        }
    }

    /**
     * Readiness keys of the note cards that were shown, by result. Not state:
     * a note becoming ready renders only its own card.
     */
    private readonly revealedAnnotationReadinessKeys = new Map<string, string>()

    getRevealedAnnotationReadinessKey = (
        resultKey: string,
    ): string | undefined => this.revealedAnnotationReadinessKeys.get(resultKey)

    rememberRevealedAnnotationReadinessKey = (
        resultKey: string,
        readinessKey: string,
    ): void => {
        this.revealedAnnotationReadinessKeys.set(resultKey, readinessKey)
    }

    private readonly gridRearrange = new GridRearrangeAnimator()
    readonly syncGridRearrange = this.gridRearrange.sync

    /**
     * One stable ref callback per virtual result item: it keeps the item
     * element map current and lets the virtualizer measure the element.
     */
    getVirtualResultItemElementRef = (
        itemKey: string,
        resources: {
            shouldMeasure: boolean
            resultVirtualizerRef: {
                current: {
                    measureElement: (element: HTMLDivElement | null) => void
                }
            }
            virtualResultItemElementsByKeyRef: {
                current: Map<string, HTMLDivElement>
            }
            virtualResultItemElementRefsByKeyRef: {
                current: Map<string, VirtualResultItemRef>
            }
        },
    ): ((element: HTMLDivElement | null) => void) => {
        const {
            shouldMeasure,
            resultVirtualizerRef,
            virtualResultItemElementsByKeyRef,
            virtualResultItemElementRefsByKeyRef,
        } = resources
        const existingRef =
            virtualResultItemElementRefsByKeyRef.current.get(itemKey)
        if (existingRef?.shouldMeasure === shouldMeasure) {
            return existingRef.ref
        }
        const elementRef = (element: HTMLDivElement | null) => {
            if (element == null) {
                const previousElement =
                    virtualResultItemElementsByKeyRef.current.get(itemKey)
                if (previousElement != null) {
                    this.stopObservingResultHeight(previousElement)
                }
                virtualResultItemElementsByKeyRef.current.delete(itemKey)
                if (shouldMeasure) {
                    resultVirtualizerRef.current.measureElement(null)
                }
                return
            }
            if (
                virtualResultItemElementsByKeyRef.current.get(itemKey) ===
                element
            ) {
                return
            }
            virtualResultItemElementsByKeyRef.current.set(itemKey, element)
            if (shouldMeasure) {
                resultVirtualizerRef.current.measureElement(element)
            } else if (itemRef.hasExpandedHeight) {
                // A remounted card starts collapsed, but the virtualizer
                // still has its expanded size.
                this.resultCardHeightMayChangeBinding?.callback(
                    itemKey,
                    'collapsed',
                )
            }
        }
        const itemRef: VirtualResultItemRef = { shouldMeasure, ref: elementRef }
        virtualResultItemElementRefsByKeyRef.current.set(itemKey, itemRef)
        return elementRef
    }

    observeResultHeightOnce(
        element: HTMLDivElement,
        onResize: (entry: ResizeObserverEntry) => void,
        measureExact = false,
    ): void {
        if (this.pendingResultHeightMeasurements.has(element)) {
            return
        }
        const stop = observeResize(element, ([entry]) => {
            this.stopObservingResultHeight(element)
            if (
                entry != null &&
                element.isConnected &&
                (measureExact ||
                    element.hasAttribute('data-measure-result-height'))
            ) {
                onResize(entry)
            }
        })
        this.pendingResultHeightMeasurements.set(element, stop)
    }

    private stopObservingResultHeight(element: HTMLDivElement): void {
        this.pendingResultHeightMeasurements.get(element)?.()
        this.pendingResultHeightMeasurements.delete(element)
    }

    setDirectResultItemElement = (
        elementsByKey: Map<string, HTMLDivElement>,
        itemKey: string,
        element: HTMLDivElement | null,
    ): void => {
        if (element == null) {
            elementsByKey.delete(itemKey)
            return
        }
        elementsByKey.set(itemKey, element)
    }

    private resultCardHeightMayChangeBinding: {
        resources: SearchResultCardHeightMeasurementResources
        callback: ResultCardHeightChangeHandler
    } | null = null

    getResultCardHeightMayChangeHandler(
        resources: SearchResultCardHeightMeasurementResources,
    ): ResultCardHeightChangeHandler {
        const binding = this.resultCardHeightMayChangeBinding
        if (
            binding == null ||
            binding.resources.resultVirtualizerRef !==
                resources.resultVirtualizerRef ||
            binding.resources.virtualResultItemElementRefsByKeyRef !==
                resources.virtualResultItemElementRefsByKeyRef ||
            binding.resources.virtualResultItemElementsByKeyRef !==
                resources.virtualResultItemElementsByKeyRef ||
            binding.resources.pendingVirtualResultItemMeasureFrameIdsRef !==
                resources.pendingVirtualResultItemMeasureFrameIdsRef
        ) {
            const {
                resultVirtualizerRef,
                virtualResultItemElementsByKeyRef,
                virtualResultItemElementRefsByKeyRef,
                pendingVirtualResultItemMeasureFrameIdsRef,
            } = resources
            const nextBinding: NonNullable<
                typeof this.resultCardHeightMayChangeBinding
            > = {
                resources,
                callback: (itemKey, reason) => {
                    const element =
                        virtualResultItemElementsByKeyRef.current.get(itemKey)
                    if (element == null) {
                        return
                    }
                    const itemRef =
                        virtualResultItemElementRefsByKeyRef.current.get(
                            itemKey,
                        )
                    if (itemRef == null) return
                    const wasExpanded = itemRef.hasExpandedHeight
                    if (
                        !itemRef.shouldMeasure &&
                        (reason === 'expanded' || reason === 'collapsed')
                    ) {
                        itemRef.hasExpandedHeight = reason === 'expanded'
                    }
                    if (
                        reason === 'tags' ||
                        wasExpanded ||
                        itemRef.hasExpandedHeight
                    ) {
                        this.observeResultHeightOnce(
                            element,
                            (entry) => {
                                const virtualizer = resultVirtualizerRef.current
                                const index =
                                    virtualizer.indexFromElement(element)
                                const height =
                                    entry.borderBoxSize[0]?.blockSize ??
                                    entry.contentRect.height
                                if (index >= 0 && height > 0) {
                                    virtualizer.resizeItem(index, height)
                                }
                            },
                            true,
                        )
                        return
                    }
                    if (!itemRef.shouldMeasure) {
                        return
                    }
                    resultVirtualizerRef.current.measureElement(element)
                    if (
                        pendingVirtualResultItemMeasureFrameIdsRef.current[
                            itemKey
                        ] != null
                    ) {
                        return
                    }
                    pendingVirtualResultItemMeasureFrameIdsRef.current[
                        itemKey
                    ] = window.requestAnimationFrame(() => {
                        delete pendingVirtualResultItemMeasureFrameIdsRef
                            .current[itemKey]
                        const nextElement =
                            virtualResultItemElementsByKeyRef.current.get(
                                itemKey,
                            )
                        if (
                            !nextElement?.hasAttribute(
                                'data-measure-result-height',
                            )
                        ) {
                            return
                        }
                        resultVirtualizerRef.current.measureElement(nextElement)
                    })
                },
            }
            this.resultCardHeightMayChangeBinding = nextBinding
            return nextBinding.callback
        }
        return binding.callback
    }
}
