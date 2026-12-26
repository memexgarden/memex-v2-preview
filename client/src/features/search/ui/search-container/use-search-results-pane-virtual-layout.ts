import { SEARCH_RESULTS_LIST_GAP_PX } from "./layout";
import type { SearchResultCardLayoutInputs } from "./search-result-card-layouts";
import { getEffectiveSearchResultTagIds } from "./search-result-scoped-cache";
import { useSearchResultsVirtualLayout } from "./results-virtual-layout";
import type { SearchResultsVirtualResultItem } from "./search-result-types";
import { SEARCH_RESULT_LOADING_GRID_CARD_SPECS } from "./search-results-loading-specs";
import type { SearchResultsPaneProps } from "./search-results-pane-props";
import { isSearchResultsPromoItem } from "./search-results-promos";
import { spreadSectionTitle } from "./search-results-sections";
import type { useSearchResultsPaneState } from "./use-search-results-pane-state";
import { useDomHost } from "@/features/core/logic/dom-host";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";

type UseSearchResultsPaneVirtualLayoutInputs = Pick<
  SearchResultsPaneProps,
  | "resultsViewMode"
  | "maxMountedVirtualResultItems"
  | "allResults"
  | "actualNumColumns"
  | "gridLayout"
  | "resultsListGapPx"
  | "selectedIndex"
  | "globalLogic"
  | "getResultCardOverrides"
  | "query"
  | "resultPreviewMode"
  | "snippets"
  | "currentUserId"
  | "sharedAssetUserId"
  | "forceExpandedContentEntityIds"
  | "savingContentEntityIds"
  | "resultCardEditorContext"
  | "contentEntitySetUpdateMode"
  | "bgModules"
  | "scrollHost"
  | "loadState"
  | "loadMoreState"
  | "navigationScrollRequest"
  | "services"
  | "onGridNavigationItemsChange"
> &
  Pick<
    ReturnType<typeof useSearchResultsPaneState>,
    | "contentEntitiesById"
    | "getResultsListItemKey"
    | "isSearchResultCardsModuleReady"
    | "isSingleColumnGrid"
    | "resultCardWidthMeasurementKey"
    | "navigableVisibleResultIds"
    | "visibleListResults"
    | "referencesByContentEntityId"
    | "paneLogic"
    | "paneState"
    | "navigationIndexByResultId"
  >;
export const useSearchResultsPaneVirtualLayout = ({
  resultsViewMode,
  maxMountedVirtualResultItems,
  allResults,
  actualNumColumns,
  gridLayout,
  resultsListGapPx,
  selectedIndex,
  globalLogic,
  getResultCardOverrides,
  query,
  resultPreviewMode,
  snippets,
  currentUserId,
  sharedAssetUserId,
  forceExpandedContentEntityIds,
  savingContentEntityIds,
  resultCardEditorContext,
  contentEntitySetUpdateMode,
  bgModules,
  scrollHost,
  loadState,
  loadMoreState,
  navigationScrollRequest,
  services,
  onGridNavigationItemsChange,
  contentEntitiesById,
  getResultsListItemKey,
  isSearchResultCardsModuleReady,
  isSingleColumnGrid,
  resultCardWidthMeasurementKey,
  navigableVisibleResultIds,
  visibleListResults,
  referencesByContentEntityId,
  paneLogic,
  paneState,
  navigationIndexByResultId,
}: UseSearchResultsPaneVirtualLayoutInputs) => {
  const resultVirtualListItems: SearchResultsVirtualResultItem[] =
    resultsViewMode === "grid" || maxMountedVirtualResultItems != null
      ? allResults.flatMap((result, originalIndex) =>
          spreadSectionTitle(result, actualNumColumns).map((item) => ({
            kind: "result" as const,
            item,
            originalIndex,
          })),
        )
      : [];
  const resultVirtualListItemKeys = resultVirtualListItems.map(({ item }) =>
    getResultsListItemKey(item),
  );
  const gridItemHeightMeasurementLayoutKey = [
    isSearchResultCardsModuleReady,
    resultsViewMode,
    actualNumColumns,
    gridLayout.layoutSignature,
    // A multi-column grid knows its card width before render, so the key
    // changes once with the layout and not again a frame later, when the
    // first card's observer reports the same width.
    resultsViewMode === "grid" && !isSingleColumnGrid
      ? gridLayout.cardWidthPx
      : resultCardWidthMeasurementKey,
  ].join(":");
  const virtualListGapPx =
    resultsViewMode === "grid"
      ? gridLayout.gapPx
      : (resultsListGapPx ?? SEARCH_RESULTS_LIST_GAP_PX);
  const selectedResultId =
    selectedIndex == null
      ? undefined
      : navigableVisibleResultIds[selectedIndex];
  const selectedDirectItem =
    selectedResultId == null
      ? undefined
      : visibleListResults.find(
          ({ item }) =>
            !isSearchResultsPromoItem(item) && item.id === selectedResultId,
        )?.item;
  const tagsState = useLogicState(globalLogic.plugins.tags);
  const tagEntitiesById: SearchResultCardLayoutInputs["tagEntitiesById"] = {};
  let hasModelledTags = false;
  if (resultsViewMode === "grid") {
    for (const { item } of resultVirtualListItems) {
      if (isSearchResultsPromoItem(item) || item.hasStreamedBrowseDetails)
        continue;
      for (const tagId of getEffectiveSearchResultTagIds(
        item,
        contentEntitiesById,
      )) {
        hasModelledTags = true;
        const tag = tagsState.tagEntities[tagId];
        if (tag != null) tagEntitiesById[tagId] = tag;
      }
    }
  }
  const isLoadingTags =
    hasModelledTags &&
    (tagsState.loadState === "pristine" || tagsState.loadState === "running");
  const effectiveGridCardWidthPx =
    resultsViewMode === "grid" &&
    isSingleColumnGrid &&
    resultCardWidthMeasurementKey > 0
      ? resultCardWidthMeasurementKey
      : gridLayout.cardWidthPx;
  const cardLayoutInputs: SearchResultCardLayoutInputs = {
    resultsViewMode,
    cardWidthPx: effectiveGridCardWidthPx,
    query,
    previewMode: query.trim() ? resultPreviewMode : "chunks",
    isLoadingTags,
    currentUserId,
    userId: sharedAssetUserId,
    getResultCardOverrides,
    contentEntitiesById,
    referencesByContentEntityId,
    tagEntitiesById,
    snippetsById: snippets,
    savingById: savingContentEntityIds ?? {},
    forceExpandedById: Object.fromEntries(
      (forceExpandedContentEntityIds ?? []).map((id) => [id, true]),
    ),
    runtimeConfig: services.runtimeConfig,
    logger: services.logger,
  };
  const shouldWaitForInitialVirtualResultMeasurements =
    resultCardEditorContext === "notes" &&
    resultsViewMode === "grid" &&
    maxMountedVirtualResultItems != null &&
    contentEntitySetUpdateMode !== "patch";
  const virtualLayout = useSearchResultsVirtualLayout({
    paneLogic,
    errorHandling: bgModules.errorHandling,
    resultVirtualListItems,
    resultVirtualListItemKeys,
    resultsViewMode,
    lanes: resultsViewMode === "grid" ? actualNumColumns : 1,
    gapPx: virtualListGapPx,
    cardWidthPx: gridLayout.cardWidthPx,
    layoutKey: gridItemHeightMeasurementLayoutKey,
    measurementVersion: paneState.gridPaginationMeasurementVersion,
    maxMountedVirtualResultItems,
    scrollContainerElement: useDomHost(
      scrollHost,
      resultVirtualListItems.length > 0,
    ),
    loadState,
    loadMoreState,
    shouldWaitForInitialVirtualResultMeasurements,
    pendingBatch: paneState.gridPaginationPendingResultBatch,
    gridPaginationSkeletonCount: SEARCH_RESULT_LOADING_GRID_CARD_SPECS.length,
    navigationIndexByResultId,
    navigationScrollRequest,
    selectedIndex,
    selectedResultId,
    selectedDirectItemKey:
      selectedDirectItem == null
        ? undefined
        : getResultsListItemKey(selectedDirectItem),
    getResultsListItemKey,
    cardLayoutInputs,
    onGridNavigationItemsChange,
  });
  const {
    virtualListItems,
    mountedVirtualItems,
    hasVirtualItems,
    activeGridPaginationResultBatch,
    gridPaginationPreloadItems,
    shouldHoldGridPaginationResultBatch,
    shouldHoldResultsForMeasuredVirtualItems,
    getGridItemHeightMeasurementKey,
    hasExactGridItemHeight,
  } = virtualLayout;
  return {
    virtualLayout,
    virtualListItems,
    hasVirtualItems,
    shouldHoldResultsForMeasuredVirtualItems,
    shouldHoldGridPaginationResultBatch,
    activeGridPaginationResultBatch,
    gridPaginationPreloadItems,
    effectiveGridCardWidthPx,
    getGridItemHeightMeasurementKey,
    mountedVirtualItems,
    hasExactGridItemHeight,
  };
};
