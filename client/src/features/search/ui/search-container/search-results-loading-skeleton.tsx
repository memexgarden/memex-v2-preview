import type { CSSProperties, ReactNode } from 'react'
import { cn } from '@/features/core/ui/coss/lib/utils'
import {
    LoadingRowSkeleton,
    type LoadingRowSkeletonFrameProps,
} from '../result-cards/loading-row-skeleton'
import type { SearchLogicState, SearchResultsGridLayout } from './logic'
import {
    SEARCH_RESULT_LOADING_GRID_CARD_SPECS,
    SEARCH_RESULT_LOADING_SKELETON_ROWS,
    getSearchResultsGridLoadingSkeletonEstimatedHeightPx,
} from './search-results-loading-specs'

export type LoadingRowSkeletonMediaSlotProps = {
    children?: ReactNode
    className?: string
    $anchorToBottom: boolean
    $hasCollapsedGap: boolean
    $hasTopSpacing: boolean
    'data-result-card-media-slot'?: string
}

export type SearchResultsLoadingSkeletonMediaProps = {
    children?: ReactNode
    className?: string
    anchorToBottom: boolean
    hasCollapsedGap: boolean
    hasTopSpacing: boolean
    'data-result-card-media-slot'?: string
}

// Module-level frames keep one component type across renders, so a skeleton
// render with new layout props updates the shimmer nodes instead of
// remounting them, which would restart their animation.
export const SearchResultsLoadingSkeletonGridCardFrame = ({
    $viewMode: _viewMode,
    className,
    ...props
}: LoadingRowSkeletonFrameProps) => (
    <div
        {...props}
        data-view-mode={'grid'}
        className={cn(
            'relative',
            'box-border',
            'cursor-default',
            'flex',
            'flex-col',
            'items-stretch',
            'gap-2',
            'w-full',
            'min-w-0',
            'overflow-hidden',
            'justify-start',
            'result-card-frame',
            className,
        )}
    />
)

export const SearchResultsLoadingSkeletonListCardFrame = ({
    $viewMode: _viewMode,
    className,
    ...props
}: LoadingRowSkeletonFrameProps) => (
    <div
        {...props}
        className={cn(
            'relative',
            'box-border',
            'cursor-default',
            'flex',
            'flex-col',
            'items-stretch',
            'gap-2',
            'w-full',
            'min-w-0',
            'overflow-hidden',
            'p-1',
            'result-card-frame',
            className,
        )}
    />
)

export const SearchResultsLoadingSkeletonMediaSlotFrame = ({
    $anchorToBottom,
    $hasCollapsedGap,
    $hasTopSpacing,
    className,
    ...props
}: LoadingRowSkeletonMediaSlotProps) => (
    <div
        {...props}
        className={cn(
            'relative',
            'box-border',
            'overflow-hidden',
            'm-0.5',
            $anchorToBottom
                ? $hasCollapsedGap || $hasTopSpacing
                    ? 'pt-3'
                    : 'pt-1'
                : 'pt-0',
            className,
        )}
    />
)

const SearchResultsLoadingSkeletonListMediaSlotFrame = ({
    $anchorToBottom,
    $hasCollapsedGap,
    $hasTopSpacing,
    className,
    ...props
}: LoadingRowSkeletonMediaSlotProps) => (
    <div
        {...props}
        className={cn(
            'relative',
            'box-border',
            'overflow-hidden',
            'm-0.5',
            $anchorToBottom
                ? $hasCollapsedGap || $hasTopSpacing
                    ? 'pt-3'
                    : 'pt-1'
                : 'pt-0',
            'flex-none',
            'w-40',
            'min-w-40',
            'max-w-40',
            'h-22.5',
            'min-h-22.5',
            'max-h-22.5',
            className,
        )}
    />
)

export const SearchResultsLoadingSkeleton = ({
    isPagination,
    isDashboardList,
    isSingleColumnGrid,
    gridLayout,
    actualNumColumns,
    resultsViewMode,
    testId,
}: {
    isPagination?: boolean
    isDashboardList?: boolean
    isSingleColumnGrid: boolean
    gridLayout: SearchResultsGridLayout
    actualNumColumns: number
    resultsViewMode: SearchLogicState['viewMode']
    testId: string
}) => {
    if (resultsViewMode === 'grid') {
        const skeletonColumns = Array.from(
            {
                length: Math.max(1, actualNumColumns),
            },
            () =>
                [] as Array<
                    (typeof SEARCH_RESULT_LOADING_GRID_CARD_SPECS)[number] & {
                        skeletonIndex: number
                    }
                >,
        )
        SEARCH_RESULT_LOADING_GRID_CARD_SPECS.forEach((card, index) => {
            skeletonColumns[index % skeletonColumns.length]?.push({
                ...card,
                skeletonIndex: index,
            })
        })
        return (
            <div
                aria-hidden={'true'}
                data-testid={testId}
                className={cn(
                    'grid',
                    'grid-cols-(--search-results-loading-skeleton-grid-cols)',
                    'items-start',
                    'justify-center',
                    'gap-4',
                    'w-full',
                    'max-w-(--search-results-loading-skeleton-grid-max-w)',
                    'box-border',
                    'px-6',
                    isPagination === true ? 'pb-2' : 'pb-6',
                    'mx-auto',
                    'pointer-events-none',
                    isPagination === true
                        ? 'max-sm:px-2 max-sm:pt-0 max-sm:pb-2'
                        : 'max-sm:px-2 max-sm:pt-2 max-sm:pb-6',
                    isSingleColumnGrid &&
                        cn('grid-cols-1', 'max-w-lg', 'pr-2', 'pl-2'),
                )}
                style={
                    {
                        '--search-results-loading-skeleton-grid-cols': `repeat(${actualNumColumns}, minmax(0, ${gridLayout.cardWidthPx}px))`,
                        '--search-results-loading-skeleton-grid-max-w': `calc(${gridLayout.cardWidthPx * actualNumColumns + gridLayout.gapPx * (actualNumColumns - 1)}px + 48px)`,
                    } as CSSProperties
                }
            >
                {skeletonColumns.map((columnCards, columnIndex) => (
                    <div
                        key={columnIndex}
                        data-testid={
                            'search-results-loading-skeleton-grid-column'
                        }
                        data-column-index={columnIndex}
                        className={cn(
                            'flex',
                            'flex-col',
                            'gap-4',
                            'min-w-0',
                            'w-full',
                        )}
                    >
                        {columnCards.map((card, cardIndex) => (
                            <LoadingRowSkeleton
                                key={`${columnIndex}-${cardIndex}`}
                                cardFrame={
                                    SearchResultsLoadingSkeletonGridCardFrame
                                }
                                mediaSlotFrame={
                                    SearchResultsLoadingSkeletonMediaSlotFrame
                                }
                                viewMode="grid"
                                skeletonVariant={card.skeletonVariant}
                                hasMedia={card.hasMedia}
                                titleWidth={card.headerWidth}
                                lineCount={card.lineCount}
                                lineWidths={card.lineWidths}
                                widthPx={gridLayout.cardWidthPx}
                                heightPx={getSearchResultsGridLoadingSkeletonEstimatedHeightPx(
                                    card.skeletonIndex,
                                    gridLayout.cardWidthPx,
                                )}
                                testId="search-results-loading-skeleton-grid-card"
                            />
                        ))}
                    </div>
                ))}
            </div>
        )
    }
    return (
        <div
            aria-hidden={'true'}
            data-testid={testId}
            className={cn(
                'flex',
                'flex-col',
                'items-center',
                'gap-2.5',
                'w-full',
                'box-border',
                'px-2',
                isPagination === true ? 'pt-2.5 pb-2' : 'pt-0 pb-6',
                'pointer-events-none',
            )}
        >
            {SEARCH_RESULT_LOADING_SKELETON_ROWS.map((row, index) => (
                <div
                    key={index}
                    className={cn(
                        'w-full',
                        isDashboardList === true ? 'max-w-full' : 'max-w-xl',
                    )}
                >
                    <LoadingRowSkeleton
                        cardFrame={SearchResultsLoadingSkeletonListCardFrame}
                        mediaSlotFrame={
                            SearchResultsLoadingSkeletonListMediaSlotFrame
                        }
                        titleWidth={row.titleWidth}
                        subtitleWidth={row.subtitleWidth}
                        testId="search-results-loading-skeleton-row"
                    />
                </div>
            ))}
        </div>
    )
}
