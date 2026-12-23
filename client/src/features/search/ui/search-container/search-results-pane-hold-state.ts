import type { SearchResultsPaneProps } from "./search-results-pane-props";
import { isSearchResultsPromoItem } from "./search-results-promos";
import type { useSearchResultsPaneState } from "./use-search-results-pane-state";
import type { useSearchResultsPaneVirtualLayout } from "./use-search-results-pane-virtual-layout";

type GetSearchResultsPaneHoldStateInputs = Pick<
  SearchResultsPaneProps,
  | "loadState"
  | "allResults"
  | "filteredResultsCount"
  | "resultsViewMode"
  | "maxMountedVirtualResultItems"
> &
  Pick<
    ReturnType<typeof useSearchResultsPaneState>,
    | "visibleListResults"
    | "shouldHideAnnotationsFromDashboardList"
    | "isSearchResultCardsModuleReady"
    | "paneState"
  > &
  Pick<
    ReturnType<typeof useSearchResultsPaneVirtualLayout>,
    | "virtualListItems"
    | "hasVirtualItems"
    | "shouldHoldResultsForMeasuredVirtualItems"
  >;
export const getSearchResultsPaneHoldState = ({
  loadState,
  allResults,
  filteredResultsCount,
  resultsViewMode,
  maxMountedVirtualResultItems,
  visibleListResults,
  shouldHideAnnotationsFromDashboardList,
  isSearchResultCardsModuleReady,
  paneState,
  virtualListItems,
  hasVirtualItems,
  shouldHoldResultsForMeasuredVirtualItems,
}: GetSearchResultsPaneHoldStateInputs) => {
  "use memo";
  const shouldRenderResultsList =
    loadState === "success" ||
    (loadState !== "running" &&
      allResults.some(
        (item) =>
          !isSearchResultsPromoItem(item) &&
          item.isFake === true &&
          (item.fakeType === "pending-search-entry" ||
            item.fakeType === "pending-image-upload" ||
            item.fakeType === "pending-pdf-import"),
      ));
  const hasSearchResultSetResults =
    visibleListResults.length > 0 ||
    (!shouldHideAnnotationsFromDashboardList && filteredResultsCount > 0);
  const shouldHoldResultsForResultCardModule =
    shouldRenderResultsList &&
    hasSearchResultSetResults &&
    (!isSearchResultCardsModuleReady ||
      paneState.shouldHoldResultsForStaticDocumentContent);
  const shouldUseVirtualResultsList =
    resultsViewMode === "grid" || maxMountedVirtualResultItems != null;
  const shouldHoldResultsForVirtualItems =
    shouldUseVirtualResultsList &&
    loadState === "success" &&
    hasSearchResultSetResults &&
    virtualListItems.length > 0 &&
    (!hasVirtualItems || shouldHoldResultsForMeasuredVirtualItems);
  const shouldShowResultCardsLoadError =
    shouldHoldResultsForResultCardModule &&
    loadState === "success" &&
    paneState.loadResultCardsState === "error";
  const isHoldingResults =
    !shouldShowResultCardsLoadError &&
    (shouldHoldResultsForResultCardModule || shouldHoldResultsForVirtualItems);
  return {
    isHoldingResults,
    shouldHoldResultsForVirtualItems,
    shouldUseVirtualResultsList,
    hasSearchResultSetResults,
    shouldShowResultCardsLoadError,
    shouldHoldResultsForResultCardModule,
    shouldRenderResultsList,
  };
};
