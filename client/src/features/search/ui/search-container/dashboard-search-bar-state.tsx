import type { getDashboardSearchBarLayout } from "./dashboard-search-bar-layout";
import type { SearchComponentInnerProps } from "./search-component-props";
import { stopSearchInputReactPropagation } from "./search-composer-input";
import type { getDashboardLayoutFlags } from "./search-dashboard-layout-flags";
import type { useSearchComponentInnerCore } from "./use-search-component-inner-core";
import {
  buildDashboardImportProgress,
  filterSaveContentBulkImportProgressByTrigger,
  isDashboardImportProgressFinished,
} from "@/features/dashboard/import-progress-model";
import type {
  FocusEvent as ReactFocusEvent,
  KeyboardEvent as ReactKeyboardEvent,
} from "react";

type GetDashboardSearchBarStateInputs = {
  props: SearchComponentInnerProps;
} & Pick<
  ReturnType<typeof useSearchComponentInnerCore>,
  | "logic"
  | "searchModeDropdownSurfaceRef"
  | "saveContentBulkImportProgress"
  | "state"
> &
  Pick<
    ReturnType<typeof getDashboardSearchBarLayout>,
    | "isDashboardMobileSearchExpanded"
    | "isDashboardMobileSearchCollapsed"
    | "isDashboardMobileSearchVanilla"
    | "shouldUseDashboardMobileSearchLayout"
  > &
  Pick<
    ReturnType<typeof getDashboardLayoutFlags>,
    "shouldHideDashboardActionLabels"
  >;
export const getDashboardSearchBarState = ({
  props,
  logic,
  searchModeDropdownSurfaceRef,
  saveContentBulkImportProgress,
  state,
  isDashboardMobileSearchExpanded,
  isDashboardMobileSearchCollapsed,
  isDashboardMobileSearchVanilla,
  shouldUseDashboardMobileSearchLayout,
  shouldHideDashboardActionLabels,
}: GetDashboardSearchBarStateInputs) => {
  "use memo";
  const handleDashboardTopBarSearchInputKeyDown = (
    event: ReactKeyboardEvent<HTMLInputElement>,
  ) => {
    logic.handleTopBarSearchInputKeyDown(
      event.nativeEvent,
      event.currentTarget,
    );
    stopSearchInputReactPropagation(event);
  };
  const handleDashboardMobileSearchFrameBlur = (
    event: ReactFocusEvent<HTMLDivElement>,
  ) =>
    logic.handleDashboardMobileSearchFrameBlur({
      isExpanded: isDashboardMobileSearchExpanded,
      frameElement: event.currentTarget,
      nextFocusedElement: event.relatedTarget,
      dropdownSurfaceElement: searchModeDropdownSurfaceRef.current,
    });
  const handleResetSearchFilters = () => {
    void logic.resetSearchFilters();
  };
  const handleDashboardTopBarSearchInputFocus = () => {
    logic.clearFocusedResultSelection();
    if (isDashboardMobileSearchCollapsed) {
      logic.openDashboardMobileSearch();
    }
  };
  const searchBarBulkImportProgress =
    filterSaveContentBulkImportProgressByTrigger(
      saveContentBulkImportProgress,
      "search-bar",
    );
  const searchBarImportProgress = buildDashboardImportProgress({
    bulkProgress: searchBarBulkImportProgress,
  });
  const isSearchBarImportRunning =
    searchBarImportProgress != null &&
    !isDashboardImportProgressFinished(searchBarImportProgress);
  // The expanded and vanilla phone search states use the open layout.
  // The collapsed state makes the field read-only and hides the mode toggle.
  const isDashboardMobileSearchOpenLayout =
    isDashboardMobileSearchExpanded || isDashboardMobileSearchVanilla;
  const isMobileGlassToolbar = props.isDashboardToolbarAtBottom === true;
  const isSortIconOnly =
    shouldHideDashboardActionLabels || isMobileGlassToolbar;
  const isCollapsedMobileSearchFrame =
    (shouldUseDashboardMobileSearchLayout
      ? state.dashboardMobileSearchState
      : undefined) === "collapsed";
  return {
    handleDashboardMobileSearchFrameBlur,
    isSearchBarImportRunning,
    isCollapsedMobileSearchFrame,
    isDashboardMobileSearchOpenLayout,
    searchBarImportProgress,
    isMobileGlassToolbar,
    handleDashboardTopBarSearchInputFocus,
    handleDashboardTopBarSearchInputKeyDown,
    isSortIconOnly,
    handleResetSearchFilters,
  };
};
