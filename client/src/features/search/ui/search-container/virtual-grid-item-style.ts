import type { CSSProperties } from 'react'
import { SEARCH_RESULTS_SINGLE_GRID_CARD_MAX_WIDTH_PX } from './layout'

const SEARCH_RESULTS_SINGLE_GRID_CARD_HORIZONTAL_CLAMP_PX = 20

export const getSearchResultsVirtualGridItemStyle = ({
    lane,
    start,
    isSingleColumnGrid,
    fullWidthSingleColumnCards,
    cardWidthPx,
    gapPx,
    numColumns,
}: {
    lane: number
    start: number
    isSingleColumnGrid: boolean
    fullWidthSingleColumnCards?: boolean
    cardWidthPx: number
    gapPx: number
    numColumns: number
}): CSSProperties => {
    const transform = `translateY(${start}px)`
    if (isSingleColumnGrid) {
        if (fullWidthSingleColumnCards) {
            return {
                left: 0,
                width: '100%',
                maxWidth: 'none',
                transform: 'none',
            }
        }
        return {
            left: '50%',
            width: `calc(100% - ${SEARCH_RESULTS_SINGLE_GRID_CARD_HORIZONTAL_CLAMP_PX}px)`,
            maxWidth: `${SEARCH_RESULTS_SINGLE_GRID_CARD_MAX_WIDTH_PX}px`,
            transform: `translateX(-50%) ${transform}`,
        }
    }
    const totalGridWidth = cardWidthPx * numColumns + gapPx * (numColumns - 1)
    return {
        left: `calc(50% - ${totalGridWidth / 2}px + ${lane * (cardWidthPx + gapPx)}px)`,
        width: `${cardWidthPx}px`,
        transform,
    }
}
