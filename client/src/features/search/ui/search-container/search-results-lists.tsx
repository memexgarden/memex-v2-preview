import type { SearchResultsListItem } from "./search-result-types";
import type { getSearchResultsPaneHoldState } from "./search-results-pane-hold-state";
import type { SearchResultsPaneProps } from "./search-results-pane-props";
import type { useSearchResultsPaneState } from "./use-search-results-pane-state";
import type { useSearchResultsPaneVirtualLayout } from "./use-search-results-pane-virtual-layout";
import { SearchResultsSectionTitle } from "./search-results-section-title";
import { isSearchResultsSectionTitle } from "./search-results-sections";
import { cn } from "@/features/core/ui/coss/lib/utils";
import type { CSSProperties, ReactNode } from "react";

type SearchResultsDirectListProps = Pick<
  SearchResultsPaneProps,
  | "isUnifiedSurface"
  | "isMobilePhoneDashboard"
  | "isPhoneDashboardPreview"
  | "useExternalInnerColumn"
  | "displayContext"
  | "isMobileOverlaySelect"
> &
  Pick<
    ReturnType<typeof getSearchResultsPaneHoldState>,
    "shouldHoldResultsForVirtualItems"
  > &
  Pick<
    ReturnType<typeof useSearchResultsPaneState>,
    "visibleListResults" | "getResultsListItemKey"
  > &
  Pick<
    ReturnType<typeof useSearchResultsPaneVirtualLayout>,
    "virtualLayout"
  > & {
    renderResultsListItem: (
      item: SearchResultsListItem,
      heightMeasurementKey?: string,
    ) => ReactNode;
  };
export const SearchResultsDirectList = ({
  isUnifiedSurface,
  isMobilePhoneDashboard,
  isPhoneDashboardPreview,
  useExternalInnerColumn,
  displayContext,
  isMobileOverlaySelect,
  shouldHoldResultsForVirtualItems,
  visibleListResults,
  getResultsListItemKey,
  virtualLayout,
  renderResultsListItem,
}: SearchResultsDirectListProps) => (
  <div
    aria-hidden={shouldHoldResultsForVirtualItems ? true : undefined}
    className={cn(
      "flex",
      "flex-col",
      isUnifiedSurface ? "items-stretch" : "items-center",
      "gap-2.5",
      "w-full",
      "box-border",
      "px-2",
      isMobilePhoneDashboard && cn("px-2"),
      isPhoneDashboardPreview &&
        cn("w-full", "max-w-full", "items-stretch", "justify-stretch", "p-0"),
      "max-sm:px-2",
      !useExternalInnerColumn &&
        !(displayContext === "dashboard") &&
        cn("*:w-full", "*:max-w-xl"),
      displayContext === "dashboard" &&
        cn("items-stretch", "*:w-full", "*:max-w-full"),
      !useExternalInnerColumn &&
        isMobileOverlaySelect &&
        cn("items-stretch", "px-2.5", "*:max-w-full"),
      useExternalInnerColumn && cn("items-stretch", "*:w-full", "*:max-w-full"),
      undefined,
    )}
  >
    {visibleListResults.map(({ item }) => {
      const itemKey = getResultsListItemKey(item);
      return (
        <div
          key={itemKey}
          ref={(element) =>
            virtualLayout.setDirectResultItemElement(itemKey, element)
          }
          className={cn("w-full", "min-w-0", undefined)}
        >
          <div className={cn("w-full", "min-w-0", "*:w-full", undefined)}>
            {renderResultsListItem(item)}
          </div>
        </div>
      );
    })}
  </div>
);
type SearchResultsVirtualListProps = Pick<
  SearchResultsPaneProps,
  | "resultsViewMode"
  | "isMobilePhoneDashboard"
  | "isPhoneDashboardPreview"
  | "fullWidthSingleColumnCards"
  | "useExternalInnerColumn"
  | "displayContext"
  | "isMobileOverlaySelect"
> &
  Pick<
    ReturnType<typeof useSearchResultsPaneState>,
    "isSingleColumnGrid" | "getResultsListItemKey"
  > &
  Pick<
    ReturnType<typeof getSearchResultsPaneHoldState>,
    "shouldHoldResultsForVirtualItems"
  > &
  Pick<
    ReturnType<typeof useSearchResultsPaneVirtualLayout>,
    | "virtualLayout"
    | "mountedVirtualItems"
    | "virtualListItems"
    | "hasExactGridItemHeight"
  > & {
    getVirtualGridItemStyle: (lane: number, start: number) => CSSProperties;
    renderGridPaginationSkeletonItem: (skeletonIndex: number) => ReactNode;
    renderResultsListItem: (
      item: SearchResultsListItem,
      heightMeasurementKey?: string,
    ) => ReactNode;
  };
export const SearchResultsVirtualList = ({
  resultsViewMode,
  isMobilePhoneDashboard,
  isPhoneDashboardPreview,
  fullWidthSingleColumnCards,
  useExternalInnerColumn,
  displayContext,
  isMobileOverlaySelect,
  isSingleColumnGrid,
  getResultsListItemKey,
  shouldHoldResultsForVirtualItems,
  virtualLayout,
  mountedVirtualItems,
  virtualListItems,
  hasExactGridItemHeight,
  getVirtualGridItemStyle,
  renderGridPaginationSkeletonItem,
  renderResultsListItem,
}: SearchResultsVirtualListProps) => (
  <div
    data-single-column-grid={isSingleColumnGrid ? "true" : undefined}
    aria-hidden={shouldHoldResultsForVirtualItems ? true : undefined}
    className={cn(
      "relative",
      "w-full",
      "min-h-px",
      "box-border",
      shouldHoldResultsForVirtualItems &&
        cn("invisible", "pointer-events-none"),
      resultsViewMode === "list" && cn("px-2"),
      isMobilePhoneDashboard && resultsViewMode === "list" && cn("px-2"),
      isPhoneDashboardPreview && cn("w-full", "max-w-full", "p-0"),
      resultsViewMode === "grid" ? "max-sm:p-2" : "max-sm:px-2 max-sm:py-0",
      resultsViewMode === "grid" && cn("w-full", "max-w-full"),
      resultsViewMode === "grid" && isSingleColumnGrid && cn("px-2"),
      fullWidthSingleColumnCards && cn("p-0"),
      undefined,
    )}
    style={
      {
        height: virtualLayout.virtualResultsListHeight,
      } as CSSProperties
    }
  >
    {mountedVirtualItems.map((virtualItem) => {
      const virtualListItem = virtualListItems[virtualItem.index];
      if (virtualListItem == null) {
        return null;
      }
      const itemStyle = getVirtualGridItemStyle(
        virtualItem.lane,
        virtualItem.start,
      );
      const virtualItemMaxWidthClass =
        !useExternalInnerColumn && !(displayContext === "dashboard")
          ? "*:max-w-xl"
          : "*:max-w-full";
      if (virtualListItem.kind === "grid-pagination-skeleton") {
        return (
          <div
            key={virtualItem.key}
            data-index={virtualItem.index}
            data-testid={"search-results-grid-column"}
            data-column-index={virtualItem.lane}
            data-grid-pagination-item={"skeleton"}
            data-grid-pagination-skeleton-index={virtualListItem.skeletonIndex}
            className={cn(
              "absolute",
              "top-0",
              "box-border",
              "",
              resultsViewMode === "list" &&
                cn(
                  "left-2",
                  "right-2",
                  "*:w-full",
                  virtualItemMaxWidthClass,
                  "*:mx-auto",
                ),
              resultsViewMode === "list" &&
                displayContext === "dashboard" &&
                cn("*:w-full", "*:max-w-full"),
              !useExternalInnerColumn &&
                isMobileOverlaySelect &&
                resultsViewMode === "list" &&
                cn("px-2.5", "*:max-w-full"),
              resultsViewMode === "grid" && cn("*:w-full", "*:max-w-full"),
              undefined,
            )}
            style={itemStyle}
          >
            {renderGridPaginationSkeletonItem(virtualListItem.skeletonIndex)}
          </div>
        );
      }
      const itemKey = getResultsListItemKey(virtualListItem.item);
      const shouldMeasure =
        resultsViewMode !== "grid" ||
        !hasExactGridItemHeight(virtualListItem.item);
      return (
        <div
          key={virtualItem.key}
          ref={virtualLayout.getVirtualResultItemElementRef(
            itemKey,
            shouldMeasure,
          )}
          data-measure-result-height={shouldMeasure ? "" : undefined}
          data-index={virtualItem.index}
          data-testid={"search-results-grid-column"}
          data-column-index={virtualItem.lane}
          data-grid-pagination-item={"result"}
          className={cn(
            "absolute",
            "top-0",
            "box-border",
            "",
            resultsViewMode === "list" &&
              cn(
                "left-2",
                "right-2",
                "*:w-full",
                virtualItemMaxWidthClass,
                "*:mx-auto",
              ),
            resultsViewMode === "list" &&
              displayContext === "dashboard" &&
              cn("*:w-full", "*:max-w-full"),
            !useExternalInnerColumn &&
              isMobileOverlaySelect &&
              resultsViewMode === "list" &&
              cn("px-2.5", "*:max-w-full"),
            resultsViewMode === "grid" && cn("*:w-full", "*:max-w-full"),
            undefined,
          )}
          style={itemStyle}
        >
          <div className={cn("w-full", "min-w-0", "*:w-full", undefined)}>
            {isSearchResultsSectionTitle(virtualListItem.item)
              ? virtualItem.lane === 0 && (
                  <SearchResultsSectionTitle
                    section={virtualListItem.item.section}
                    heightPx={virtualItem.size}
                  />
                )
              : renderResultsListItem(virtualListItem.item, itemKey)}
          </div>
        </div>
      );
    })}
  </div>
);
