import type { VirtualItem, Virtualizer } from "@tanstack/react-virtual";
import type { ExtDependencies } from "@/features/core/live/types";
import type {
  SearchLogicState,
  SearchResultGridNavigationItem,
} from "./search-logic-types";
import type { GridCardPosition } from "./grid-rearrange-animator";
import { isSearchResultsSectionTitle } from "./search-results-sections";
import type { SearchResultsPaneViewLogic } from "./search-results-pane-view-logic";
import type { SearchResultsNavigationScrollRequest } from "./search-component-inner-view-logic";
import type {
  MeasuredGridItemHeight,
  SearchResultsGridPaginationBatch,
  SearchResultsListItem,
  SearchResultsVirtualItem,
  SearchResultsVirtualResultItem,
} from "./search-result-types";

export function observeVirtualItemHeightOnce(
  paneLogic: SearchResultsPaneViewLogic,
  resultVirtualizerRef: {
    current: Virtualizer<HTMLDivElement, HTMLDivElement>;
  },
  element: HTMLDivElement,
) {
  return paneLogic.observeResultHeightOnce(element, (entry) => {
    const virtualizer = resultVirtualizerRef.current;
    virtualizer.resizeItem(
      virtualizer.indexFromElement(element),
      virtualizer.options.measureElement(element, entry, virtualizer),
    );
  });
}

export function buildGridRearrangePositions(params: {
  resultsViewMode: SearchLogicState["viewMode"];
  cardWidthPx: number;
  lanes: number;
  gapPx: number;
  mountedVirtualItems: VirtualItem[];
  virtualListItems: SearchResultsVirtualItem[];
  getResultsListItemKey: (item: SearchResultsListItem) => string;
}): Map<string, GridCardPosition> {
  const gridRearrangePositions = new Map<string, GridCardPosition>();
  if (params.resultsViewMode !== "grid") {
    return gridRearrangePositions;
  }
  const gridWidth =
    params.cardWidthPx * params.lanes + params.gapPx * (params.lanes - 1);
  params.mountedVirtualItems.forEach((virtualItem) => {
    const virtualListItem = params.virtualListItems[virtualItem.index];
    // A title is stretched to level the lanes above it, so it does not move
    // like a card.
    if (
      virtualListItem?.kind !== "result" ||
      isSearchResultsSectionTitle(virtualListItem.item)
    ) {
      return;
    }
    const itemKey = params.getResultsListItemKey(virtualListItem.item);
    gridRearrangePositions.set(itemKey, {
      x:
        params.lanes > 1
          ? virtualItem.lane * (params.cardWidthPx + params.gapPx) -
            gridWidth / 2
          : 0,
      y: virtualItem.start,
      width: params.cardWidthPx,
      height: virtualItem.size,
    });
  });
  return gridRearrangePositions;
}

export type SearchResultsVirtualLayoutParams = {
  paneLogic: SearchResultsPaneViewLogic;
  errorHandling?: ExtDependencies["bgModules"]["errorHandling"];
  /** The results in the order of the list, without skeletons. */
  resultVirtualListItems: SearchResultsVirtualResultItem[];
  resultsViewMode: SearchLogicState["viewMode"];
  lanes: number;
  gapPx: number;
  /** Card width of the grid, which places each lane. */
  cardWidthPx: number;
  /** Changes when a measured grid height no longer fits the layout. */
  layoutKey: string;
  /**
   * Read by the pane so that a height a hidden preload item recorded
   * renders the pane again; the layout reads that height from its cache.
   */
  measurementVersion: number;
  maxMountedVirtualResultItems?: number;
  scrollContainerElement: HTMLDivElement | null;
  loadState: SearchLogicState["loadState"];
  loadMoreState: SearchLogicState["loadMoreState"];
  shouldWaitForInitialVirtualResultMeasurements: boolean;
  pendingBatch: SearchResultsGridPaginationBatch | null;
  gridPaginationSkeletonCount: number;
  navigationIndexByResultId: Map<string, number>;
  navigationScrollRequest: SearchResultsNavigationScrollRequest | null;
  selectedIndex?: number;
  selectedResultId?: string;
  selectedDirectItemKey?: string;
  getResultsListItemKey: (item: SearchResultsListItem) => string;
  getGridItemHeightMeasurementKey: (item: SearchResultsListItem) => string;
  hasExactGridItemHeight: (item: SearchResultsListItem) => boolean;
  warmUpcomingGridHeights: () => void;
  estimateItemSize: (
    virtualListItem: SearchResultsVirtualItem | undefined,
    measured: {
      heightsByKey: Record<string, MeasuredGridItemHeight>;
      appendedOffsetByKey: Map<string, number>;
    },
  ) => number;
  onGridNavigationItemsChange: (
    gridNavigationItems: SearchResultGridNavigationItem[],
  ) => void;
};
