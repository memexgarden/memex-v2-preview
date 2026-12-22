import { SEARCH_RESULTS_GRID_MIN_COLUMNS } from "./logic";
import {
  getLoadedSearchResultCardsModule,
  loadSearchResultCardsModule,
} from "./prepaint-text-height";
import { SearchResultCacheResourcesLogic } from "./search-result-cache-resources-logic";
import { getSearchResultCacheRelevance } from "./search-result-scoped-cache";
import type { SearchResultsListItem } from "./search-result-types";
import type { SearchResultsPaneProps } from "./search-results-pane-props";
import { SearchResultsPaneViewLogic } from "./search-results-pane-view-logic";
import { isSearchResultsPromoItem } from "./search-results-promos";
import { useSearchSelectionValue } from "./selection-controller";
import { useLogic } from "@/features/core/logic/use-logic";

type UseSearchResultsPaneStateInputs = Pick<
  SearchResultsPaneProps,
  | "selectionController"
  | "displayContext"
  | "resultsViewMode"
  | "allResults"
  | "onVisibleResultIdsChange"
  | "deviceInfo"
  | "onFocusResultIndex"
  | "loadState"
  | "bgModules"
  | "actualNumColumns"
  | "globalLogic"
  | "searchLogic"
  | "searchResultReferencesByContentEntityId"
  | "currentContentEntityId"
  | "suppressedAnnotationReferenceEntityIds"
>;
export const useSearchResultsPaneState = ({
  selectionController,
  displayContext,
  resultsViewMode,
  allResults,
  onVisibleResultIdsChange,
  deviceInfo,
  onFocusResultIndex,
  loadState,
  bgModules,
  actualNumColumns,
  globalLogic,
  searchLogic,
  searchResultReferencesByContentEntityId,
  currentContentEntityId,
  suppressedAnnotationReferenceEntityIds,
}: UseSearchResultsPaneStateInputs) => {
  const hasSelectedContent = useSearchSelectionValue(
    selectionController,
    (selection) => selection.selectedContentIds.length > 0,
  );
  const shouldHideAnnotationsFromDashboardList =
    displayContext === "dashboard" && resultsViewMode === "list";
  const visibleListResults = shouldHideAnnotationsFromDashboardList
    ? allResults
        .map((item, originalIndex) => ({
          item,
          originalIndex,
        }))
        .filter(
          ({ item }) =>
            isSearchResultsPromoItem(item) || item.type !== "annotation",
        )
    : allResults.map((item, originalIndex) => ({
        item,
        originalIndex,
      }));
  const navigableVisibleResultIds = (
    resultsViewMode === "list"
      ? visibleListResults.map(({ item }) => item)
      : allResults
  ).flatMap((item) => (isSearchResultsPromoItem(item) ? [] : [item.id]));
  const hasStaticDocumentResults = (
    resultsViewMode === "list"
      ? visibleListResults.map(({ item }) => item)
      : allResults
  ).some(
    (item) =>
      !isSearchResultsPromoItem(item) &&
      (item.type === "annotation" || item.type === "selector"),
  );
  const logicInputs6: ConstructorParameters<
    typeof SearchResultsPaneViewLogic
  >[0]["initialInputs"] = {
    loadSearchResultCardsModule,
    initialSearchResultCardsModule: getLoadedSearchResultCardsModule(),
    navigableVisibleResultIds,
    onVisibleResultIdsChange,
    shouldUseHoverInteractions: deviceInfo.shouldUseHoverInteractions,
    onFocusResultIndex,
    hasStaticDocumentResults,
    isResultSetLoading: loadState === "running",
  };
  const { logic: paneLogic, state: paneState } = useLogic({
    LogicClass: SearchResultsPaneViewLogic,
    deps: { bgModules },
    inputs: logicInputs6,
  });
  const resolvePaneStateUpdate = <T>(
    current: T,
    update: T | ((current: T) => T),
  ): T =>
    typeof update === "function"
      ? (update as (value: T) => T)(current)
      : update;
  const searchResultCardsModule = paneState.searchResultCardsModule;
  const isSearchResultCardsModuleReady = searchResultCardsModule != null;
  const UniversalResultCardComponent =
    searchResultCardsModule?.UniversalResultCard;
  const TwitterProfileClaimCardComponent =
    searchResultCardsModule?.TwitterProfileClaimCard;
  const getResultsListItemKey = (item: SearchResultsListItem): string =>
    isSearchResultsPromoItem(item)
      ? item.renderKey
      : (item.renderKey ?? item.id);
  const navigationIndexByResultId = new Map(
    navigableVisibleResultIds.map((id, index) => [id, index]),
  );
  const isSingleColumnGrid =
    resultsViewMode === "grid" &&
    actualNumColumns === SEARCH_RESULTS_GRID_MIN_COLUMNS;
  const needsObservedCardWidth =
    resultsViewMode === "list" || isSingleColumnGrid;
  const firstResultCard =
    resultsViewMode === "list"
      ? visibleListResults.find(({ item }) => !isSearchResultsPromoItem(item))
          ?.item
      : allResults.find((item) => !isSearchResultsPromoItem(item));
  const firstResultCardId =
    firstResultCard != null && !isSearchResultsPromoItem(firstResultCard)
      ? firstResultCard.id
      : undefined;
  const observedResultCardElement = paneState.observedResultCardElement;
  const setObservedResultCardElement = paneLogic.setObservedResultCardElement;
  const resultCardWidthMeasurementKey = paneState.resultCardWidthMeasurementKey;
  const setResultCardWidthMeasurementKey = (
    update: number | ((current: number) => number),
  ): void =>
    paneLogic.setResultCardWidthMeasurementKey(
      resolvePaneStateUpdate(
        paneLogic.state.resultCardWidthMeasurementKey,
        update,
      ),
    );
  const {
    logic: cacheResources,
    state: {
      snapshot: { contentEntitiesById, referencesByContentEntityId },
    },
  } = useLogic({
    LogicClass: SearchResultCacheResourcesLogic,
    deps: {
      globalLogic,
      searchLogic,
      getResultCacheRelevance: getSearchResultCacheRelevance,
    },
    inputs: {
      allResults,
      searchResultReferencesByContentEntityId,
      currentContentEntityId,
      suppressedAnnotationReferenceEntityIds,
    },
  });
  return {
    observedResultCardElement,
    needsObservedCardWidth,
    paneLogic,
    contentEntitiesById,
    getResultsListItemKey,
    isSearchResultCardsModuleReady,
    isSingleColumnGrid,
    resultCardWidthMeasurementKey,
    navigableVisibleResultIds,
    visibleListResults,
    referencesByContentEntityId,
    paneState,
    navigationIndexByResultId,
    UniversalResultCardComponent,
    cacheResources,
    TwitterProfileClaimCardComponent,
    firstResultCardId,
    setObservedResultCardElement,
    shouldHideAnnotationsFromDashboardList,
    hasSelectedContent,
  };
};
