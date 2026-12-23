import { LoadingRowSkeleton } from "../result-cards/loading-row-skeleton";
import type { SearchResultsListItem } from "./search-result-types";
import {
  SearchResultsLoadingSkeletonGridCardFrame,
  SearchResultsLoadingSkeletonMediaSlotFrame,
} from "./search-results-loading-skeleton";
import {
  SEARCH_RESULT_LOADING_GRID_CARD_SPECS,
  getSearchResultsGridLoadingSkeletonEstimatedHeightPx,
} from "./search-results-loading-specs";
import type { SearchResultsPaneProps } from "./search-results-pane-props";
import type { useSearchResultsPaneState } from "./use-search-results-pane-state";
import type { useSearchResultsPaneVirtualLayout } from "./use-search-results-pane-virtual-layout";
import { observeResize } from "@/features/core/logic/observe-resize";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";

type GridPaginationPreloadItemProps = {
  itemKey: string;
  children: ReactNode;
  onMeasured: (itemKey: string, height: number) => void;
};
const GridPaginationPreloadItem = ({
  itemKey,
  children,
  onMeasured,
}: GridPaginationPreloadItemProps) => {
  const elementRef = useRef<HTMLDivElement | null>(null);
  // Effect: resize observer that reports the preloaded grid item's height after layout.
  useEffect(() => {
    const element = elementRef.current;
    if (element == null) {
      return;
    }
    return observeResize(element, ([entry]) => {
      if (entry == null) return;
      const height = Math.ceil(
        entry.borderBoxSize[0]?.blockSize ?? entry.contentRect.height,
      );
      if (Number.isFinite(height) && height > 0) {
        onMeasured(itemKey, height);
      }
    });
  }, [itemKey, onMeasured]);
  return (
    <div ref={elementRef} data-grid-pagination-preload-item={itemKey}>
      {children}
    </div>
  );
};
type SearchResultsGridPaginationSkeletonItemProps = Pick<
  SearchResultsPaneProps,
  "gridLayout"
> & { skeletonIndex: number };
export const SearchResultsGridPaginationSkeletonItem = ({
  gridLayout,
  skeletonIndex,
}: SearchResultsGridPaginationSkeletonItemProps) => {
  const card =
    SEARCH_RESULT_LOADING_GRID_CARD_SPECS[
      skeletonIndex % SEARCH_RESULT_LOADING_GRID_CARD_SPECS.length
    ] ?? SEARCH_RESULT_LOADING_GRID_CARD_SPECS[0];
  if (card == null) {
    return null;
  }
  return (
    <div
      className={cn(
        "w-full",
        "h-(--memex-grid-pagination-skeleton-height)",
        "min-h-(--memex-grid-pagination-skeleton-height)",
        "pointer-events-none",
        undefined,
      )}
      style={
        {
          "--memex-grid-pagination-skeleton-height": `${getSearchResultsGridLoadingSkeletonEstimatedHeightPx(skeletonIndex, gridLayout.cardWidthPx)}px`,
        } as CSSProperties
      }
    >
      <LoadingRowSkeleton
        cardFrame={SearchResultsLoadingSkeletonGridCardFrame}
        mediaSlotFrame={SearchResultsLoadingSkeletonMediaSlotFrame}
        viewMode="grid"
        skeletonVariant={card.skeletonVariant}
        hasMedia={card.hasMedia}
        titleWidth={card.headerWidth}
        lineCount={card.lineCount}
        lineWidths={card.lineWidths}
        widthPx={gridLayout.cardWidthPx}
        heightPx={getSearchResultsGridLoadingSkeletonEstimatedHeightPx(
          skeletonIndex,
          gridLayout.cardWidthPx,
        )}
        testId="search-results-grid-pagination-pending-card"
      />
    </div>
  );
};
type SearchResultsGridPaginationPendingContentPreloadProps = Pick<
  ReturnType<typeof useSearchResultsPaneVirtualLayout>,
  | "shouldHoldGridPaginationResultBatch"
  | "activeGridPaginationResultBatch"
  | "gridPaginationPreloadItems"
  | "effectiveGridCardWidthPx"
  | "getGridItemHeightMeasurementKey"
  | "virtualLayout"
> &
  Pick<
    ReturnType<typeof useSearchResultsPaneState>,
    "getResultsListItemKey"
  > & {
    renderResultsListItem: (
      item: SearchResultsListItem,
      heightMeasurementKey?: string,
    ) => ReactNode;
  };
export const SearchResultsGridPaginationPendingContentPreload = ({
  shouldHoldGridPaginationResultBatch,
  activeGridPaginationResultBatch,
  gridPaginationPreloadItems,
  effectiveGridCardWidthPx,
  getGridItemHeightMeasurementKey,
  virtualLayout,
  getResultsListItemKey,
  renderResultsListItem,
}: SearchResultsGridPaginationPendingContentPreloadProps) => {
  if (
    !shouldHoldGridPaginationResultBatch ||
    activeGridPaginationResultBatch == null ||
    gridPaginationPreloadItems.length === 0
  ) {
    return null;
  }
  return (
    <div
      aria-hidden={"true"}
      data-testid={"search-results-grid-pagination-content-preload"}
      className={cn(
        "absolute",
        "-translate-x-full",
        "top-0",
        "w-(--memex-grid-pagination-preload-width)",
        "h-0",
        "overflow-hidden",
        "invisible",
        "pointer-events-none",
        undefined,
      )}
      style={
        {
          "--memex-grid-pagination-preload-width": `${effectiveGridCardWidthPx}px`,
        } as CSSProperties
      }
    >
      {gridPaginationPreloadItems.map(({ item }) => (
        <GridPaginationPreloadItem
          key={getResultsListItemKey(item)}
          itemKey={getGridItemHeightMeasurementKey(item)}
          onMeasured={virtualLayout.handleGridPaginationPreloadItemMeasured}
        >
          {renderResultsListItem(item)}
        </GridPaginationPreloadItem>
      ))}
    </div>
  );
};
