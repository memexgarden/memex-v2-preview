export const SEARCH_RESULTS_GRID_ESTIMATED_ITEM_HEIGHT_PX = 430
const SEARCH_RESULTS_LOADING_SKELETON_COUNT = 10
const SEARCH_RESULTS_GRID_LOADING_SKELETON_COUNT = 15

const SEARCH_RESULT_LOADING_SKELETON_TITLE_WIDTHS = [
    '72%',
    '58%',
    '84%',
    '66%',
    '76%',
] as const
const SEARCH_RESULT_LOADING_SKELETON_SUBTITLE_WIDTHS = [
    '38%',
    '46%',
    '32%',
    '42%',
    '35%',
] as const
export const SEARCH_RESULT_LOADING_SKELETON_ROWS = Array.from(
    {
        length: SEARCH_RESULTS_LOADING_SKELETON_COUNT,
    },
    (_, index) => ({
        titleWidth:
            SEARCH_RESULT_LOADING_SKELETON_TITLE_WIDTHS[
                index % SEARCH_RESULT_LOADING_SKELETON_TITLE_WIDTHS.length
            ] ?? SEARCH_RESULT_LOADING_SKELETON_TITLE_WIDTHS[0],
        subtitleWidth:
            SEARCH_RESULT_LOADING_SKELETON_SUBTITLE_WIDTHS[
                index % SEARCH_RESULT_LOADING_SKELETON_SUBTITLE_WIDTHS.length
            ] ?? SEARCH_RESULT_LOADING_SKELETON_SUBTITLE_WIDTHS[0],
    }),
)
const SEARCH_RESULT_LOADING_GRID_CARD_VARIANTS = [
    'social-post-with-media',
    'image',
    'website',
    'social-post',
] as const
export const SEARCH_RESULT_LOADING_GRID_CARD_SPECS = Array.from(
    {
        length: SEARCH_RESULTS_GRID_LOADING_SKELETON_COUNT,
    },
    (_, index) => {
        const skeletonVariant =
            SEARCH_RESULT_LOADING_GRID_CARD_VARIANTS[
                index % SEARCH_RESULT_LOADING_GRID_CARD_VARIANTS.length
            ] ?? SEARCH_RESULT_LOADING_GRID_CARD_VARIANTS[0]
        const hasMedia = skeletonVariant !== 'social-post'
        return {
            hasMedia,
            skeletonVariant,
            headerWidth:
                SEARCH_RESULT_LOADING_SKELETON_TITLE_WIDTHS[
                    index % SEARCH_RESULT_LOADING_SKELETON_TITLE_WIDTHS.length
                ] ?? SEARCH_RESULT_LOADING_SKELETON_TITLE_WIDTHS[0],
            lineCount: hasMedia ? 1 : 4,
            lineWidths: ['88%', '72%', '80%', '54%'],
        }
    },
)
export const getSearchResultsGridLoadingSkeletonEstimatedHeightPx = (
    index: number,
    cardWidthPx: number,
): number => {
    const card =
        SEARCH_RESULT_LOADING_GRID_CARD_SPECS[
            index % SEARCH_RESULT_LOADING_GRID_CARD_SPECS.length
        ] ?? SEARCH_RESULT_LOADING_GRID_CARD_SPECS[0]
    if (card == null) {
        return SEARCH_RESULTS_GRID_ESTIMATED_ITEM_HEIGHT_PX
    }
    if (card.skeletonVariant === 'image') {
        return 206
    }
    if (card.skeletonVariant === 'social-post') {
        return 184
    }
    return 83 + Math.round(Math.max(0, cardWidthPx - 6) * (9 / 16))
}
