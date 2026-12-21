import { measureVirtualResult } from './measure-virtual-result'
import { useEffect, useLayoutEffect, useRef } from 'react'
import type { RefObject } from 'react'
import { elementScroll, useVirtualizer } from '@tanstack/react-virtual'
import type { Virtualizer } from '@tanstack/react-virtual'
import { observeResize } from '@/features/core/logic/observe-resize'
import { useLogic } from '@/features/core/logic/use-logic'
import { SearchGridPaginationBatchLogic } from './grid-view-logic'
import type { MeasuredGridItemHeight, SearchResultsVirtualItem } from './index'
import type { VirtualResultItemRef } from './search-results-pane-view-logic'
import {
    buildGridRearrangePositions,
    observeVirtualItemHeightOnce,
    type SearchResultsVirtualLayoutParams,
} from './results-virtual-layout-types'
import {
    buildGridNavigationItems,
    buildGridPaginationSkeletonItems,
    getVirtualItemSizeKey,
    isMeasuredGridItemHeight,
    resolveGridPaginationBatches,
    selectMountedVirtualItems,
} from './results-virtual-layout-model'

const SEARCH_RESULTS_VIRTUAL_OVERSCAN = 8

/**
 * The virtualized results list: the TanStack virtualizer, the measured grid
 * heights, and the grid pagination batch that waits for its heights. React
 * Compiler cannot compile a component that calls the virtualizer, so this
 * hook holds it and every read of its mutable caches, and returns plain
 * values for the results pane.
 */
export function useSearchResultsVirtualLayout(
    params: SearchResultsVirtualLayoutParams,
) {
    const {
        paneLogic,
        resultVirtualListItems,
        resultsViewMode,
        layoutKey,
        maxMountedVirtualResultItems,
        scrollContainerElement,
        getResultsListItemKey,
        getGridItemHeightMeasurementKey,
    } = params
    const virtualResultItemElementsByKeyRef = useRef(
        new Map<string, HTMLDivElement>(),
    )
    const virtualResultItemElementRefsByKeyRef = useRef(
        new Map<string, VirtualResultItemRef>(),
    )
    const directResultItemElementsByKeyRef = useRef(
        new Map<string, HTMLDivElement>(),
    )
    const pendingVirtualResultItemMeasureFrameIdsRef = useRef<
        Record<string, number>
    >({})
    const pendingScrollOffsetRef = useRef<number | null>(null)
    const measuredGridItemHeightsByKeyRef = useRef<
        Record<string, MeasuredGridItemHeight>
    >({})
    /** The result keys of the last committed, fully measured grid. */
    const committedGridKeysRef = useRef<string[]>([])
    const lastHandledNavigationScrollRequestKeyRef = useRef<number | null>(null)
    const resultVirtualListItemKeys = resultVirtualListItems.map(({ item }) =>
        getResultsListItemKey(item),
    )
    const { detectedBatch, detectedItemKeys, activeBatch } =
        resolveGridPaginationBatches({
            isGrid: resultsViewMode === 'grid',
            resultVirtualListItems,
            itemKeys: resultVirtualListItemKeys,
            committedKeys: committedGridKeysRef.current,
            pendingBatch: params.pendingBatch,
        })
    const gridPaginationPreloadItems =
        activeBatch == null
            ? []
            : activeBatch.items.filter(({ item }) => {
                  if (
                      isMeasuredGridItemHeight(
                          measuredGridItemHeightsByKeyRef.current[
                              getGridItemHeightMeasurementKey(item)
                          ],
                          layoutKey,
                      )
                  ) {
                      return false
                  }
                  return !params.hasExactGridItemHeight(item)
              })
    const shouldHoldActiveBatch =
        activeBatch != null && gridPaginationPreloadItems.length > 0
    const visibleResultItems =
        shouldHoldActiveBatch && activeBatch != null
            ? resultVirtualListItems.slice(0, activeBatch.startIndex)
            : resultVirtualListItems
    const appendedOffsetByKey = new Map(
        (activeBatch?.itemKeys ?? detectedItemKeys).map((key, index) => [
            key,
            index,
        ]),
    )
    const skeletonItems = buildGridPaginationSkeletonItems({
        activeBatch,
        shouldHoldActiveBatch,
        shouldRenderLoadingSkeletons:
            (resultsViewMode === 'grid' &&
                params.loadMoreState === 'running' &&
                params.loadState !== 'running' &&
                resultVirtualListItems.length > 0) ||
            shouldHoldActiveBatch,
        resultCount: resultVirtualListItems.length,
        skeletonCount: params.gridPaginationSkeletonCount,
    })
    const virtualListItems: SearchResultsVirtualItem[] = [
        ...visibleResultItems,
        ...skeletonItems,
    ]
    const getVirtualizerItemSizeKey = (
        virtualListItem: SearchResultsVirtualItem,
    ) => getVirtualItemSizeKey(virtualListItem, params)
    const { state: paginationBatchState } = useLogic({
        LogicClass: SearchGridPaginationBatchLogic,
        deps: { paneLogic, errorHandling: params.errorHandling },
        inputs: {
            detectedBatch,
            activeBatch,
            shouldHoldActiveBatch,
            resultVirtualListItemKeys,
            isGrid: resultsViewMode === 'grid',
            layoutKey,
            warmUpcomingGridHeights: params.warmUpcomingGridHeights,
        },
    })
    const isHeightModelReady = paginationBatchState.isHeightModelReady
    // Effect: prunes the measured-height and element-ref caches of DOM result items that left the list.
    useEffect(() => {
        const currentKeySet = new Set(
            resultVirtualListItems.map(({ item }) =>
                getResultsListItemKey(item),
            ),
        )
        const currentMeasurementKeySet = new Set(
            resultVirtualListItems.map(({ item }) =>
                getGridItemHeightMeasurementKey(item),
            ),
        )
        Object.keys(measuredGridItemHeightsByKeyRef.current).forEach((key) => {
            if (!currentMeasurementKeySet.has(key)) {
                delete measuredGridItemHeightsByKeyRef.current[key]
            }
        })
        virtualResultItemElementRefsByKeyRef.current.forEach((_ref, key) => {
            if (!currentKeySet.has(key)) {
                virtualResultItemElementRefsByKeyRef.current.delete(key)
            }
        })
    }, [
        resultVirtualListItems,
        getResultsListItemKey,
        getGridItemHeightMeasurementKey,
    ])
    const estimateVirtualItemSize = (index: number): number =>
        params.estimateItemSize(virtualListItems[index], {
            heightsByKey: measuredGridItemHeightsByKeyRef.current,
            appendedOffsetByKey,
        })
    // oxlint-disable-next-line react/incompatible-library -- TanStack useVirtualizer is isolated in this hook so React Compiler skips only this hook and receives plain values in the results pane
    const resultVirtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement>({
        count: virtualListItems.length,
        getScrollElement: () => scrollContainerElement,
        observeElementRect: (instance, callback) => {
            const element = instance.scrollElement
            if (element == null) {
                return
            }
            return observeResize(element, ([entry]) => {
                if (entry == null) return
                const pendingOffset = pendingScrollOffsetRef.current
                if (pendingOffset != null) {
                    pendingScrollOffsetRef.current = null
                    elementScroll(pendingOffset, {}, instance)
                }
                const { width, height } = entry.contentRect
                const box = entry.borderBoxSize[0]
                callback({
                    width: box?.inlineSize ?? width,
                    height: box?.blockSize ?? height,
                })
            })
        },
        scrollToFn: (offset, options, instance) => {
            // TanStack restores the offset on attach. Wait for the first
            // resize notification so that scrollTo uses a laid-out container.
            if (options.adjustments == null && options.behavior == null) {
                pendingScrollOffsetRef.current = offset
                return
            }
            pendingScrollOffsetRef.current = null
            elementScroll(offset, options, instance)
        },
        getItemKey: (index) => {
            const virtualListItem = virtualListItems[index]
            return virtualListItem == null
                ? index
                : getVirtualizerItemSizeKey(virtualListItem)
        },
        estimateSize: estimateVirtualItemSize,
        gap: params.gapPx,
        lanes: params.lanes,
        laneAssignmentMode: 'estimate',
        overscan: SEARCH_RESULTS_VIRTUAL_OVERSCAN,
        initialRect: {
            width: 800,
            height: 800,
        },
        measureElement: (element, entry) =>
            measureVirtualResult(
                element,
                entry,
                params,
                virtualListItems,
                resultVirtualizerRef,
                measuredGridItemHeightsByKeyRef,
                estimateVirtualItemSize,
            ),
        useAnimationFrameWithResizeObserver: true,
    })
    const resultVirtualizerRef: RefObject<
        Virtualizer<HTMLDivElement, HTMLDivElement>
    > = useRef(resultVirtualizer)
    resultVirtualizerRef.current = resultVirtualizer
    const handleResultCardHeightMayChange =
        paneLogic.getResultCardHeightMayChangeHandler({
            resultVirtualizerRef,
            virtualResultItemElementsByKeyRef,
            virtualResultItemElementRefsByKeyRef,
            pendingVirtualResultItemMeasureFrameIdsRef,
        })
    // Effect: cancels pending measurement animation frames on unmount.
    useEffect(() => {
        return () => {
            Object.values(
                pendingVirtualResultItemMeasureFrameIdsRef.current,
            ).forEach((frameId) => {
                window.cancelAnimationFrame(frameId)
            })
            pendingVirtualResultItemMeasureFrameIdsRef.current = {}
        }
    }, [])
    // Effect: refreshes the virtualizer's computed sizes and observes mounted estimates when the grid layout changes.
    useLayoutEffect(() => {
        resultVirtualizer.measure()
        resultVirtualizer.getVirtualItems()
        virtualResultItemElementsByKeyRef.current.forEach((element, key) => {
            const itemRef =
                virtualResultItemElementRefsByKeyRef.current.get(key)
            if (itemRef?.shouldMeasure) {
                observeVirtualItemHeightOnce(
                    paneLogic,
                    resultVirtualizerRef,
                    element,
                )
            } else if (itemRef?.hasExpandedHeight) {
                handleResultCardHeightMayChange(key, 'expanded')
            }
        })
    }, [
        layoutKey,
        isHeightModelReady,
        paneLogic,
        resultVirtualizer,
        handleResultCardHeightMayChange,
    ])
    const virtualItems = resultVirtualizer.getVirtualItems()
    const mountedVirtualItems = selectMountedVirtualItems({
        virtualItems,
        virtualListItems,
        maxMounted: maxMountedVirtualResultItems,
        gapPx: params.gapPx,
        // The virtualizer's last observed scroll offset and rect: reading
        // the element during render would force a layout.
        viewportStart: resultVirtualizer.scrollOffset ?? 0,
        viewportHeight: resultVirtualizer.scrollRect?.height ?? 0,
        estimateSize: estimateVirtualItemSize,
        getSizeKey: getVirtualizerItemSizeKey,
    })
    const gridRearrangePositions = buildGridRearrangePositions({
        resultsViewMode,
        cardWidthPx: params.cardWidthPx,
        lanes: params.lanes,
        gapPx: params.gapPx,
        mountedVirtualItems,
        virtualListItems,
        getResultsListItemKey,
    })
    const estimatedVirtualResultsListHeight = virtualListItems.reduce(
        (totalHeight, _item, index) =>
            totalHeight +
            estimateVirtualItemSize(index) +
            (index > 0 ? params.gapPx : 0),
        0,
    )
    const virtualResultsListHeight =
        resultVirtualizer.getTotalSize() || estimatedVirtualResultsListHeight
    const gridNavigationItems =
        resultsViewMode !== 'grid'
            ? []
            : buildGridNavigationItems(
                  resultVirtualizer.measurementsCache,
                  virtualListItems,
                  params.navigationIndexByResultId,
              )
    const gridNavigationItemsKey = gridNavigationItems
        .map(
            (item) =>
                `${item.resultId}:${item.navigationIndex}:${item.virtualIndex}:${item.lane}:${item.start}:${item.end}`,
        )
        .join('\0')
    const { onGridNavigationItemsChange } = params
    const latestGridNavigationItemsRef = useRef(gridNavigationItems)
    latestGridNavigationItemsRef.current = gridNavigationItems
    const lastReportedGridNavigationRef = useRef<{
        key: string
        handler: typeof onGridNavigationItemsChange
    } | null>(null)
    // Effect: the virtualizer's measured grid positions, for keyboard navigation. RX-08
    useEffect(() => {
        if (
            lastReportedGridNavigationRef.current?.key ===
                gridNavigationItemsKey &&
            lastReportedGridNavigationRef.current.handler ===
                onGridNavigationItemsChange
        ) {
            return
        }
        lastReportedGridNavigationRef.current = {
            key: gridNavigationItemsKey,
            handler: onGridNavigationItemsChange,
        }
        onGridNavigationItemsChange(latestGridNavigationItemsRef.current)
    }, [gridNavigationItemsKey, onGridNavigationItemsChange])
    const areMountedVirtualResultHeightsMeasured =
        mountedVirtualItems.length > 0 &&
        mountedVirtualItems.every((virtualItem) => {
            const virtualListItem = virtualListItems[virtualItem.index]
            if (
                virtualListItem?.kind !== 'result' ||
                'listItemType' in virtualListItem.item ||
                params.hasExactGridItemHeight(virtualListItem.item)
            ) {
                return true
            }
            return isMeasuredGridItemHeight(
                measuredGridItemHeightsByKeyRef.current[
                    getGridItemHeightMeasurementKey(virtualListItem.item)
                ],
                layoutKey,
            )
        })
    const shouldHoldResultsForMeasuredVirtualItems =
        params.shouldWaitForInitialVirtualResultMeasurements &&
        params.loadState === 'success' &&
        mountedVirtualItems.length > 0 &&
        !areMountedVirtualResultHeightsMeasured
    const hasVirtualItems = virtualItems.length > 0
    const visibleResultItemCount = visibleResultItems.length
    // Effect: result keys of the grid on screen, so the next render detects an appended page. RX-08
    useEffect(() => {
        if (resultsViewMode !== 'grid') {
            committedGridKeysRef.current = []
            return
        }
        if (
            shouldHoldResultsForMeasuredVirtualItems ||
            !hasVirtualItems ||
            visibleResultItemCount !== resultVirtualListItems.length
        ) {
            return
        }
        committedGridKeysRef.current = resultVirtualListItems.map(({ item }) =>
            getResultsListItemKey(item),
        )
    }, [
        getResultsListItemKey,
        hasVirtualItems,
        resultVirtualListItems,
        resultsViewMode,
        shouldHoldResultsForMeasuredVirtualItems,
        visibleResultItemCount,
    ])
    // Effect: slides the cards that stay mounted to their new place when the column count changes, through the CSS `translate` of their elements.
    useLayoutEffect(() => {
        paneLogic.syncGridRearrange({
            isGrid: resultsViewMode === 'grid',
            layoutKey,
            lanes: params.lanes,
            positions: gridRearrangePositions,
            elementsByKey: virtualResultItemElementsByKeyRef.current,
        })
    })
    const { navigationScrollRequest, selectedIndex, selectedResultId } = params
    const selectedDirectItemKey = params.selectedDirectItemKey
    const selectedVirtualItemIndex =
        selectedResultId == null
            ? -1
            : virtualListItems.findIndex(
                  (virtualListItem) =>
                      virtualListItem.kind === 'result' &&
                      !('listItemType' in virtualListItem.item) &&
                      virtualListItem.item.id === selectedResultId,
              )
    // Effect: scrolls the virtualizer or the result element to the result selected with the keyboard.
    useEffect(() => {
        if (navigationScrollRequest == null || selectedIndex == null) {
            return
        }
        if (
            lastHandledNavigationScrollRequestKeyRef.current ===
            navigationScrollRequest.key
        ) {
            return
        }
        if (selectedIndex === navigationScrollRequest.previousSelectedIndex) {
            return
        }
        if (resultsViewMode === 'grid' && selectedVirtualItemIndex < 0) {
            return
        }
        if (resultsViewMode !== 'grid' && selectedDirectItemKey == null) {
            return
        }
        lastHandledNavigationScrollRequestKeyRef.current =
            navigationScrollRequest.key
        if (resultsViewMode === 'grid') {
            resultVirtualizer.scrollToIndex(selectedVirtualItemIndex, {
                align: 'auto',
                behavior: 'auto',
            })
            return
        }
        if (selectedDirectItemKey != null) {
            directResultItemElementsByKeyRef.current
                .get(selectedDirectItemKey)
                ?.scrollIntoView({
                    block: 'nearest',
                    inline: 'nearest',
                })
        }
    }, [
        navigationScrollRequest,
        resultVirtualizer,
        resultsViewMode,
        selectedDirectItemKey,
        selectedIndex,
        selectedVirtualItemIndex,
    ])
    return {
        virtualListItems,
        mountedVirtualItems,
        virtualResultsListHeight,
        hasVirtualItems,
        visibleResultItemCount,
        resultVirtualListItemKeys,
        activeGridPaginationResultBatch: activeBatch,
        gridPaginationPreloadItems,
        shouldHoldGridPaginationResultBatch: shouldHoldActiveBatch,
        areMountedVirtualResultHeightsMeasured,
        shouldHoldResultsForMeasuredVirtualItems,
        getVirtualResultItemElementRef: (
            itemKey: string,
            shouldMeasure: boolean,
        ) =>
            paneLogic.getVirtualResultItemElementRef(itemKey, {
                shouldMeasure,
                resultVirtualizerRef,
                virtualResultItemElementsByKeyRef,
                virtualResultItemElementRefsByKeyRef,
            }),
        setDirectResultItemElement: (
            itemKey: string,
            element: HTMLDivElement | null,
        ) =>
            paneLogic.setDirectResultItemElement(
                directResultItemElementsByKeyRef.current,
                itemKey,
                element,
            ),
        handleResultCardHeightMayChange,
        handleGridPaginationPreloadItemMeasured: (
            itemKey: string,
            measuredHeight: number,
        ) =>
            paneLogic.recordGridPaginationPreloadItemHeight({
                measuredGridItemHeightsByKey:
                    measuredGridItemHeightsByKeyRef.current,
                layoutKey,
                itemKey,
                measuredHeight,
                heldItemKeys: gridPaginationPreloadItems.map(({ item }) =>
                    getGridItemHeightMeasurementKey(item),
                ),
            }),
    }
}
