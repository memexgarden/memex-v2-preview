import type { Virtualizer } from '@tanstack/react-virtual'
import type { MeasuredGridItemHeight, SearchResultsVirtualItem } from './index'
import {
    observeVirtualItemHeightOnce,
    type SearchResultsVirtualLayoutParams,
} from './results-virtual-layout-types'

export function measureVirtualResult(
    element: HTMLDivElement,
    entry: ResizeObserverEntry | undefined,
    {
        paneLogic,
        resultsViewMode,
        layoutKey,
        getGridItemHeightMeasurementKey,
    }: SearchResultsVirtualLayoutParams,
    virtualListItems: SearchResultsVirtualItem[],
    resultVirtualizerRef: {
        current: Virtualizer<HTMLDivElement, HTMLDivElement>
    },
    measuredGridItemHeightsByKeyRef: {
        current: Record<string, MeasuredGridItemHeight>
    },
    estimateVirtualItemSize: (index: number) => number,
) {
    const index = Number(element.getAttribute('data-index'))
    const virtualListItem = virtualListItems[index]
    const shouldMeasure = element.hasAttribute('data-measure-result-height')
    if (entry == null) {
        if (shouldMeasure) {
            observeVirtualItemHeightOnce(
                paneLogic,
                resultVirtualizerRef,
                element,
            )
        }
        return estimateVirtualItemSize(index)
    }
    // The observer's box excludes the transform used to animate cards.
    const measuredHeight =
        entry.borderBoxSize[0]?.blockSize ?? entry.contentRect.height
    // TanStack can still observe a row mounted before the height
    // model loaded. Honor its live box without caching it as an
    // estimate or overwriting an expansion with the collapsed size.
    if (
        shouldMeasure &&
        resultsViewMode === 'grid' &&
        virtualListItem?.kind === 'result' &&
        Number.isFinite(measuredHeight) &&
        measuredHeight > 0
    ) {
        const itemKey = getGridItemHeightMeasurementKey(virtualListItem.item)
        const currentMeasurement =
            measuredGridItemHeightsByKeyRef.current[itemKey]
        if (
            currentMeasurement?.layoutKey !== layoutKey ||
            currentMeasurement.height !== measuredHeight
        ) {
            measuredGridItemHeightsByKeyRef.current[itemKey] = {
                layoutKey,
                height: measuredHeight,
            }
        }
    }
    return Number.isFinite(measuredHeight) && measuredHeight > 0
        ? measuredHeight
        : estimateVirtualItemSize(index)
}
