import {
  SEARCH_RESULTS_GRID_MIN_COLUMNS,
  calculateSearchResultsGridLayout,
} from "./logic";
import { isRenderableSearchResultEntity } from "../../utils/search-result-entities";
import type { SearchComponentInnerProps } from "./search-component-props";
import type { getDashboardLayoutFlags } from "./search-dashboard-layout-flags";
import { SearchMobilePullRefreshLogic } from "./search-mobile-pull-refresh-logic";
import type {
  SearchResultsListItem,
  SelectedSearchResultEntity,
} from "./search-result-types";
import {
  hidesAnnotationResults,
  isAnnotationResult,
} from "./search-results-hidden-items";
import {
  CLAIM_TWITTER_ACCOUNT_RENDER_KEY,
  TWITTER_INSTALL_PROMO_RENDER_KEY,
  insertInlinePromoIntoSearchResults,
} from "./search-results-promos";
import { insertSearchResultsSectionTitles } from "./search-results-sections";
import type { getUnifiedSurfaceAndPromoFlags } from "./search-unified-surface-flags";
import { useSearchResultsListSelection } from "./selection-controller";
import type { useSearchComponentInnerCore } from "./use-search-component-inner-core";
import { useLogic } from "@/features/core/logic/use-logic";
import { resolveCurrentContentEntity } from "@/features/core/utils/content-entity-cache";

type UseSearchResultsListModelInputs = {
  props: SearchComponentInnerProps;
} & Pick<
  ReturnType<typeof useSearchComponentInnerCore>,
  | "logic"
  | "isDragSelectionActive"
  | "scrollContainerRef"
  | "mobilePullRefreshIndicatorRef"
  | "selectionController"
  | "contentEntities"
  | "state"
  | "searchLogicProps"
  | "resultsGlobalState"
  | "resultsPaneInputsLogic"
> &
  Pick<
    ReturnType<typeof getDashboardLayoutFlags>,
    "isMobilePhoneDashboard" | "isOverlaySelect"
  > &
  Pick<
    ReturnType<typeof getUnifiedSurfaceAndPromoFlags>,
    | "shouldShowInstallCapturePromo"
    | "twitterClaimDashboardNotice"
    | "shouldShowClaimTwitterAccountCard"
    | "previewTwitterProfile"
  >;
export const useSearchResultsListModel = ({
  props,
  logic,
  isDragSelectionActive,
  scrollContainerRef,
  mobilePullRefreshIndicatorRef,
  selectionController,
  contentEntities,
  state,
  searchLogicProps,
  resultsGlobalState,
  resultsPaneInputsLogic,
  isMobilePhoneDashboard,
  isOverlaySelect,
  shouldShowInstallCapturePromo,
  twitterClaimDashboardNotice,
  shouldShowClaimTwitterAccountCard,
  previewTwitterProfile,
}: UseSearchResultsListModelInputs) => {
  const { logic: mobilePullRefreshLogic } = useLogic({
    LogicClass: SearchMobilePullRefreshLogic,
    deps: { searchLogic: logic },
    inputs: {
      isMobilePhoneDashboard,
      isDragSelectionActive,
      scrollContainerRef,
      indicatorRef: mobilePullRefreshIndicatorRef,
    },
  });
  // Changes only while the selection view is active.
  const resultsListSelection =
    useSearchResultsListSelection(selectionController);
  const baseResults = (
    resultsListSelection.isSelectionViewActive
      ? resultsListSelection.selectedContentIds
          .map((id): SelectedSearchResultEntity | undefined => {
            const entity = contentEntities[id];
            if (!entity) {
              return undefined;
            }
            return {
              ...entity,
              renderKey: `selected:${id}`,
              selectedResultContentId: id,
            } as SelectedSearchResultEntity;
          })
          .filter((entity): entity is SelectedSearchResultEntity =>
            Boolean(entity),
          )
      : logic.getAllResults(state, searchLogicProps, resultsGlobalState)
  ).filter(isRenderableSearchResultEntity);
  const shouldShowInlineInstallCapturePromo =
    shouldShowInstallCapturePromo &&
    twitterClaimDashboardNotice == null &&
    !resultsListSelection.isSelectionViewActive &&
    baseResults.length > 0;
  const searchResultsWithInlineInstallPromo: SearchResultsListItem[] =
    shouldShowInlineInstallCapturePromo
      ? insertInlinePromoIntoSearchResults<SearchResultsListItem>(
          [...baseResults],
          {
            listItemType: "twitter-install-promo",
            renderKey: TWITTER_INSTALL_PROMO_RENDER_KEY,
          },
        )
      : [...baseResults];
  const gridLayout = calculateSearchResultsGridLayout({
    containerWidth: state.containerWidth,
    isFullWidthGrid: props.isUnifiedSurface === true,
    maxColumnCount: state.gridMaxColumnCount ?? undefined,
  });
  const autoGridLayout = calculateSearchResultsGridLayout({
    containerWidth: state.containerWidth,
    isFullWidthGrid: props.isUnifiedSurface === true,
  });
  const shouldForceSingleColumnGrid =
    autoGridLayout.columnCount === SEARCH_RESULTS_GRID_MIN_COLUMNS;
  const shouldUseSingleColumnCards =
    props.forceSingleColumnCards === true || shouldForceSingleColumnGrid;
  const resolvedResultsViewMode = shouldUseSingleColumnCards
    ? "grid"
    : state.viewMode;
  const resultsViewMode = resolvedResultsViewMode;
  const actualNumColumns =
    props.forceSingleColumnCards === true || resultsViewMode !== "grid"
      ? 1
      : gridLayout.columnCount;
  // The same array while the results are the same: `getAllResults` and the
  // promos build a new one on each change of the search state.
  const allResults =
    resultsPaneInputsLogic.keepResultsList<SearchResultsListItem>(
      insertSearchResultsSectionTitles(
        shouldShowClaimTwitterAccountCard && previewTwitterProfile
          ? [
              {
                listItemType: "claim-twitter-account",
                renderKey: CLAIM_TWITTER_ACCOUNT_RENDER_KEY,
              },
              ...searchResultsWithInlineInstallPromo,
            ]
          : searchResultsWithInlineInstallPromo,
        resultsListSelection.isSelectionViewActive
          ? undefined
          : state.goodMatchResultIds,
        actualNumColumns,
        hidesAnnotationResults({
          displayContext: props.displayContext,
          resultsViewMode,
        })
          ? isAnnotationResult
          : undefined,
      ),
    );
  const currentPageEntity = isOverlaySelect
    ? resolveCurrentContentEntity(resultsGlobalState)
    : undefined;
  const currentContentEntityId =
    props.currentContentEntityId ?? currentPageEntity?.id;
  const inlineNotesContentViewId = state.notesContentViewId;
  const inlineNotesSourceContext =
    inlineNotesContentViewId != null
      ? state.notesSourceContextByContentEntityId[inlineNotesContentViewId]
      : undefined;
  return {
    autoGridLayout,
    inlineNotesContentViewId,
    inlineNotesSourceContext,
    mobilePullRefreshLogic,
    resultsViewMode,
    allResults,
    gridLayout,
    actualNumColumns,
    currentContentEntityId,
    resultsListSelection,
  };
};
