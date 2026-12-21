import type { VirtualItem } from '@tanstack/react-virtual'
import type { SearchLogicState, SearchResultGridNavigationItem } from './logic'
import type {
    MeasuredGridItemHeight,
    SearchResultsGridPaginationBatch,
    SearchResultsListItem,
    SearchResultsVirtualGridPaginationSkeletonItem,
    SearchResultsVirtualItem,
    SearchResultsVirtualResultItem,
} from './index'

const SKELETON_KEY_PREFIX = 'grid-pagination-skeleton'

export const isMeasuredGridItemHeight = (
    measurement: MeasuredGridItemHeight | undefined,
    layoutKey: string,
) =>
    measurement != null &&
    measurement.layoutKey === layoutKey &&
    Number.isFinite(measurement.height) &&
    measurement.height > 0

/** The key of an item, also its React identity; in the grid it follows the item's height signature, never the layout, so a resize keeps the cards mounted. */
export const getVirtualItemSizeKey = (
    virtualListItem: SearchResultsVirtualItem,
    params: {
        resultsViewMode: SearchLogicState['viewMode']
        getResultsListItemKey: (item: SearchResultsListItem) => string
        getGridItemHeightMeasurementKey: (item: SearchResultsListItem) => string
    },
): string => {
    if (virtualListItem.kind === 'grid-pagination-skeleton') {
        return virtualListItem.key
    }
    return params.resultsViewMode === 'grid'
        ? params.getGridItemHeightMeasurementKey(virtualListItem.item)
        : params.getResultsListItemKey(virtualListItem.item)
}

/**
 * The page a load-more appended to the committed grid, and the batch the pane
 * may hold back: that page, or the pending batch while it still matches.
 */
export const resolveGridPaginationBatches = (params: {
    isGrid: boolean
    resultVirtualListItems: SearchResultsVirtualResultItem[]
    itemKeys: string[]
    committedKeys: string[]
    pendingBatch: SearchResultsGridPaginationBatch | null
}) => {
    const { itemKeys, committedKeys, pendingBatch } = params
    const isAppend =
        params.isGrid &&
        committedKeys.length > 0 &&
        itemKeys.length > committedKeys.length &&
        committedKeys.every((key, index) => itemKeys[index] === key)
    const detectedItemKeys = isAppend
        ? itemKeys.slice(committedKeys.length)
        : []
    const detectedBatch: SearchResultsGridPaginationBatch | null =
        detectedItemKeys.length > 0
            ? {
                  batchKey: detectedItemKeys.join('\0'),
                  startIndex: committedKeys.length,
                  items: params.resultVirtualListItems.slice(
                      committedKeys.length,
                  ),
                  itemKeys: detectedItemKeys,
              }
            : null
    const activeBatch =
        detectedBatch ??
        (pendingBatch != null &&
        pendingBatch.itemKeys.every(
            (key, index) => itemKeys[pendingBatch.startIndex + index] === key,
        )
            ? pendingBatch
            : null)
    return { detectedBatch, detectedItemKeys, activeBatch }
}

/** Skeletons in place of a held batch, or after the results while a page loads. */
export const buildGridPaginationSkeletonItems = (params: {
    activeBatch: SearchResultsGridPaginationBatch | null
    shouldHoldActiveBatch: boolean
    shouldRenderLoadingSkeletons: boolean
    resultCount: number
    skeletonCount: number
}): SearchResultsVirtualGridPaginationSkeletonItem[] => {
    const { activeBatch, resultCount } = params
    if (params.shouldHoldActiveBatch && activeBatch != null) {
        return activeBatch.items.map((_, skeletonIndex) => ({
            kind: 'grid-pagination-skeleton',
            key: `${SKELETON_KEY_PREFIX}-${activeBatch.startIndex}-${skeletonIndex}`,
            originalIndex: activeBatch.startIndex + skeletonIndex,
            skeletonIndex,
        }))
    }
    if (!params.shouldRenderLoadingSkeletons) {
        return []
    }
    return Array.from({ length: params.skeletonCount }, (_, skeletonIndex) => ({
        kind: 'grid-pagination-skeleton',
        key: `${SKELETON_KEY_PREFIX}-${resultCount}-${skeletonIndex}`,
        originalIndex: resultCount + skeletonIndex,
        skeletonIndex,
    }))
}

type MountedVirtualItem = Pick<
    VirtualItem,
    'key' | 'index' | 'start' | 'end' | 'size' | 'lane'
>

/**
 * The items to mount: the virtualizer's items, estimated items while it has
 * none yet, and at most `maxMounted` around the viewport.
 */
export const selectMountedVirtualItems = (params: {
    virtualItems: MountedVirtualItem[]
    virtualListItems: SearchResultsVirtualItem[]
    maxMounted?: number
    gapPx: number
    viewportStart: number
    viewportHeight: number
    estimateSize: (index: number) => number
    getSizeKey: (virtualListItem: SearchResultsVirtualItem) => string
}): MountedVirtualItem[] => {
    const { virtualItems, virtualListItems, maxMounted } = params
    let items = virtualItems
    if (
        virtualItems.length === 0 &&
        maxMounted != null &&
        maxMounted > 0 &&
        virtualListItems.length > 0
    ) {
        let nextStart = 0
        items = virtualListItems
            .slice(0, maxMounted)
            .map((virtualListItem, index) => {
                const size = params.estimateSize(index)
                const item = {
                    key: params.getSizeKey(virtualListItem),
                    index,
                    start: nextStart,
                    end: nextStart + size,
                    size,
                    lane: 0,
                }
                nextStart += size + params.gapPx
                return item
            })
    }
    if (maxMounted == null || maxMounted <= 0 || items.length <= maxMounted) {
        return items
    }
    const viewportEnd = params.viewportStart + params.viewportHeight
    const firstVisibleIndex = items.findIndex(
        (item) => item.start + item.size >= params.viewportStart,
    )
    let lastVisibleIndex = -1
    for (let index = items.length - 1; index >= 0; index -= 1) {
        if (items[index]?.start <= viewportEnd) {
            lastVisibleIndex = index
            break
        }
    }
    const visibleStartIndex = firstVisibleIndex >= 0 ? firstVisibleIndex : 0
    const visibleEndIndex =
        lastVisibleIndex >= visibleStartIndex
            ? lastVisibleIndex
            : visibleStartIndex
    const initialStartIndex = Math.max(
        0,
        visibleStartIndex - Math.min(5, visibleStartIndex),
    )
    const startIndex = Math.max(
        0,
        Math.min(initialStartIndex, visibleEndIndex - maxMounted + 1),
    )
    return items.slice(startIndex, startIndex + maxMounted)
}

/** The measured grid positions of the results, which keyboard navigation uses. */
export const buildGridNavigationItems = (
    measurements: MountedVirtualItem[],
    virtualListItems: SearchResultsVirtualItem[],
    navigationIndexByResultId: Map<string, number>,
): SearchResultGridNavigationItem[] =>
    measurements.flatMap((measurement) => {
        const virtualListItem = virtualListItems[measurement.index]
        if (
            virtualListItem?.kind !== 'result' ||
            'listItemType' in virtualListItem.item
        ) {
            return []
        }
        const navigationIndex = navigationIndexByResultId.get(
            virtualListItem.item.id,
        )
        if (navigationIndex == null) {
            return []
        }
        const { start, end, lane, index } = measurement
        if (
            !Number.isFinite(start) ||
            !Number.isFinite(end) ||
            !Number.isFinite(lane) ||
            end <= start
        ) {
            return []
        }
        return [
            {
                resultId: virtualListItem.item.id,
                navigationIndex,
                virtualIndex: index,
                lane,
                start,
                end,
                center: start + (end - start) / 2,
            },
        ]
    })
