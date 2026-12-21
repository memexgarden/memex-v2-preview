function parseGridColumnCount(value: unknown): number | null {
    const numericValue =
        typeof value === 'string' && value.trim().length > 0
            ? Number(value)
            : value

    if (typeof numericValue !== 'number' || !Number.isFinite(numericValue)) {
        return null
    }

    return Math.trunc(numericValue)
}

export type SearchResultsGridLayout = {
    columnCount: number
    cardWidthPx: number
    gapPx: number
    horizontalPaddingPx: number
    layoutSignature: string
}

export const SEARCH_RESULTS_GRID_GAP_PX = 24
export const SEARCH_RESULTS_GRID_HORIZONTAL_PADDING_PX = 24
export const SEARCH_RESULTS_GRID_MIN_CARD_WIDTH_PX = 350
export const SEARCH_RESULTS_GRID_MAX_CARD_WIDTH_PX = 400
export const SEARCH_RESULTS_LIST_CARD_MAX_WIDTH_PX = 580
export const SEARCH_RESULTS_GRID_MIN_COLUMNS = 1
export const SEARCH_RESULTS_GRID_MAX_COLUMNS = 8
export const SEARCH_RESULTS_GRID_BREAKPOINT_OFFSET_PX = 100

export const clampSearchResultsGridColumnCount = (value: number): number => {
    const parsedValue = parseGridColumnCount(value)
    if (parsedValue == null) {
        return SEARCH_RESULTS_GRID_MAX_COLUMNS
    }

    return Math.min(
        SEARCH_RESULTS_GRID_MAX_COLUMNS,
        Math.max(SEARCH_RESULTS_GRID_MIN_COLUMNS, parsedValue),
    )
}

export function parsePersistedGridColumnCount(value: unknown): number | null {
    const parsedValue = parseGridColumnCount(value)
    if (parsedValue == null) {
        return null
    }

    return clampSearchResultsGridColumnCount(parsedValue)
}

export const calculateSearchResultsGridLayout = ({
    containerWidth,
    isFullWidthGrid = false,
    maxColumnCount = SEARCH_RESULTS_GRID_MAX_COLUMNS,
}: {
    containerWidth: number
    isFullWidthGrid?: boolean
    maxColumnCount?: number
}): SearchResultsGridLayout => {
    const safeContainerWidth = Number.isFinite(containerWidth)
        ? Math.max(0, containerWidth)
        : 0
    const availableWidth = Math.max(
        0,
        safeContainerWidth - SEARCH_RESULTS_GRID_HORIZONTAL_PADDING_PX * 2,
    )
    const safeMaxColumnCount = clampSearchResultsGridColumnCount(maxColumnCount)
    const columnCount = Math.min(
        safeMaxColumnCount,
        Math.max(
            SEARCH_RESULTS_GRID_MIN_COLUMNS,
            Math.floor(
                (availableWidth +
                    SEARCH_RESULTS_GRID_BREAKPOINT_OFFSET_PX +
                    SEARCH_RESULTS_GRID_GAP_PX) /
                    (SEARCH_RESULTS_GRID_MIN_CARD_WIDTH_PX +
                        SEARCH_RESULTS_GRID_GAP_PX),
            ),
        ),
    )
    const totalGapWidth = SEARCH_RESULTS_GRID_GAP_PX * (columnCount - 1)
    const rawCardWidth =
        columnCount > 0
            ? Math.max(0, (availableWidth - totalGapWidth) / columnCount)
            : 0
    const maxCardWidthPx = isFullWidthGrid
        ? SEARCH_RESULTS_LIST_CARD_MAX_WIDTH_PX
        : SEARCH_RESULTS_GRID_MAX_CARD_WIDTH_PX
    const cardWidthPx = Math.min(rawCardWidth, maxCardWidthPx)
    const roundedCardWidth = Math.round(cardWidthPx * 100) / 100

    return {
        columnCount,
        cardWidthPx: roundedCardWidth,
        gapPx: SEARCH_RESULTS_GRID_GAP_PX,
        horizontalPaddingPx: SEARCH_RESULTS_GRID_HORIZONTAL_PADDING_PX,
        layoutSignature: `${columnCount}:${roundedCardWidth.toFixed(2)}`,
    }
}
