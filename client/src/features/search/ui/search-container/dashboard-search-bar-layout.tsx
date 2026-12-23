import { SEARCH_RESULTS_GRID_MIN_COLUMNS } from "./logic";
import type { SearchComponentInnerProps } from "./search-component-props";
import {
  DASHBOARD_COMPACT_SEARCH_INPUT_OFFSET_PX,
  DASHBOARD_SEARCH_INPUT_SINGLE_COLUMN_MAX_WIDTH_PX,
} from "./search-container-constants";
import type { getDashboardLayoutFlags } from "./search-dashboard-layout-flags";
import type { useSearchComponentInnerCore } from "./use-search-component-inner-core";
import type { useSearchResultsListModel } from "./use-search-results-list-model";
import type { ReactNode } from "react";

type GetDashboardSearchBarLayoutInputs = {
  props: SearchComponentInnerProps;
} & Pick<ReturnType<typeof useSearchComponentInnerCore>, "logic" | "state"> &
  Pick<ReturnType<typeof useSearchResultsListModel>, "autoGridLayout"> &
  Pick<ReturnType<typeof getDashboardLayoutFlags>, "isMobilePhoneDashboard"> & {
    searchComposerBody: ReactNode;
  };
export const getDashboardSearchBarLayout = ({
  props,
  logic,
  state,
  autoGridLayout,
  isMobilePhoneDashboard,
  searchComposerBody,
}: GetDashboardSearchBarLayoutInputs) => {
  "use memo";
  const effectiveSearchComposerBody = props.composerSlot ?? searchComposerBody;
  const resultCardActions =
    props.onOpenNotes != null
      ? logic.resultCardActionsWithOpenNotes
      : logic.resultCardActions;
  const displayedGridColumnCount = Math.min(
    state.gridMaxColumnCount ?? autoGridLayout.columnCount,
    autoGridLayout.columnCount,
  );
  const shouldShowDashboardViewModeToggle =
    autoGridLayout.columnCount > SEARCH_RESULTS_GRID_MIN_COLUMNS;
  const shouldCompactDashboardSearchInput =
    state.containerWidth <
    DASHBOARD_SEARCH_INPUT_SINGLE_COLUMN_MAX_WIDTH_PX +
      DASHBOARD_COMPACT_SEARCH_INPUT_OFFSET_PX;
  const isDashboardMobileSearchVanilla =
    isMobilePhoneDashboard && state.dashboardMobileSearchState === "vanilla";
  const isDashboardMobileSearchExpanded =
    isMobilePhoneDashboard && state.dashboardMobileSearchState === "expanded";
  const isDashboardMobileSearchCollapsed =
    isMobilePhoneDashboard && state.dashboardMobileSearchState === "collapsed";
  const shouldUseDashboardMobileSearchLayout =
    isMobilePhoneDashboard &&
    (isDashboardMobileSearchVanilla ||
      isDashboardMobileSearchExpanded ||
      isDashboardMobileSearchCollapsed);
  return {
    displayedGridColumnCount,
    shouldShowDashboardViewModeToggle,
    isDashboardMobileSearchExpanded,
    isDashboardMobileSearchCollapsed,
    isDashboardMobileSearchVanilla,
    shouldUseDashboardMobileSearchLayout,
    shouldCompactDashboardSearchInput,
    effectiveSearchComposerBody,
    resultCardActions,
  };
};
