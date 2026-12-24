import type { ResolvedDashboardFilterSidebarMode } from "../search-filter-sidebar/search-filter-sidebar-types";
import { DASHBOARD_FULLSCREEN_FILTER_MAX_WIDTH_PX } from "./search-logic-constants";
import type { SearchComponentInnerProps } from "./search-component-props";
import { DASHBOARD_ACTION_LABEL_MIN_CONTAINER_WIDTH_PX } from "./search-container-constants";
import { getSearchPlaceholder } from "./search-placeholder";
import type { useSearchComponentInnerCore } from "./use-search-component-inner-core";

type GetDashboardLayoutFlagsInputs = {
  props: SearchComponentInnerProps;
} & Pick<
  ReturnType<typeof useSearchComponentInnerCore>,
  "logic" | "state" | "innerViewState"
>;
export const getDashboardLayoutFlags = ({
  props,
  logic,
  state,
  innerViewState,
}: GetDashboardLayoutFlagsInputs) => {
  "use memo";
  const isSharedSearchMode = props.sharedSearchScope != null;
  const sharedAssetUserId = props.sharedSearchScope?.ownerUserId;
  const currentUserId = props.currentUserId;
  const searchResultDateFormat = props.searchResultDateFormat;
  const isOverlaySelect = props.displayContext === "overlay-select";
  const isMobile = props.isMobile;
  const isTouchDevice = props.deviceInfo.isTouchDevice;
  const isNarrowViewport =
    typeof window !== "undefined" && window.innerWidth <= 768;
  const isMobileOverlaySelect = isOverlaySelect && isNarrowViewport;
  const isDashboard = props.displayContext === "dashboard";
  const isWebsiteDashboardRoute =
    typeof window !== "undefined" && window.location.pathname === "/dashboard";
  const searchPlaceholder = getSearchPlaceholder({
    isOverlaySelect,
    isPhoneLayout: isMobile || isNarrowViewport,
    mobileSearchPlaceholder: props.mobileSearchPlaceholder,
    pageScopeContentEntityId: props.pageScopeContentEntityId,
    selectedContentScope: state.selectedContentScope,
  });
  const hasImportableDraftUrls = logic.hasImportableQueryUrls(state.draftQuery);
  const dashboardViewType = props.dashboardViewType ?? "desktop";
  const shouldUseDashboardTouchInteractions = isDashboard && isTouchDevice;
  const isMobileSelectionAction =
    isMobile || shouldUseDashboardTouchInteractions;
  const isMobilePhoneDashboard =
    isDashboard && dashboardViewType === "mobilePhone";
  const isMobileTabletPortraitDashboard =
    isDashboard &&
    dashboardViewType === "mobileTablet" &&
    props.dashboardOrientation === "portrait";
  const isSingleColumnDashboard =
    isMobilePhoneDashboard || isMobileTabletPortraitDashboard;
  const isMobileResultInteractionUx = shouldUseDashboardTouchInteractions;
  const shouldDeferStartupFocus =
    isDashboard &&
    dashboardViewType === "desktop" &&
    !props.isMobileDashboardPreview;
  const shouldAutoFocusSearchInput =
    props.autoFocusSearchInput === true ||
    (props.autoFocusSearchInput !== false && !props.isMobileDashboardPreview);
  const isAutomaticDashboardFocusRequest =
    shouldDeferStartupFocus &&
    shouldAutoFocusSearchInput &&
    props.focusSearchInputRequestKey === innerViewState.initialFocusRequestKey;
  const dashboardFilterAvailableWidth =
    props.dashboardViewportWidth == null
      ? state.containerWidth
      : Math.min(props.dashboardViewportWidth, state.containerWidth);
  const shouldUseFullscreenDashboardFilters =
    isSingleColumnDashboard ||
    dashboardFilterAvailableWidth < DASHBOARD_FULLSCREEN_FILTER_MAX_WIDTH_PX;
  const shouldHideDashboardActionLabels =
    state.containerWidth < DASHBOARD_ACTION_LABEL_MIN_CONTAINER_WIDTH_PX;
  const dashboardFilterSidebarMode: ResolvedDashboardFilterSidebarMode =
    isDashboard
      ? shouldUseFullscreenDashboardFilters
        ? "fullscreen"
        : state.dashboardFilterSidebarMode
      : "overlay";
  const controlledFilterSidebarState = props.controlledFilterSidebarState;
  const effectiveFilterSidebarMode =
    controlledFilterSidebarState?.mode ?? dashboardFilterSidebarMode;
  const effectiveIsFiltersOpen =
    controlledFilterSidebarState?.isOpen ?? state.isFiltersOpen;
  const effectiveToggleFilters =
    controlledFilterSidebarState?.onToggleOpen ?? logic.toggleFilters;
  const shouldDockFiltersInline =
    isDashboard && effectiveFilterSidebarMode === "locked";
  const dashboardCardViewType = shouldUseDashboardTouchInteractions
    ? dashboardViewType
    : undefined;
  const isPhoneDashboardPreview =
    props.isMobileDashboardPreview === true && isMobilePhoneDashboard;
  const shouldPadMobileDashboardResultsForFooter =
    isDashboard &&
    dashboardViewType !== "desktop" &&
    props.displayContext === "dashboard";
  return {
    isSharedSearchMode,
    isDashboard,
    effectiveIsFiltersOpen,
    isMobilePhoneDashboard,
    shouldAutoFocusSearchInput,
    shouldDeferStartupFocus,
    isAutomaticDashboardFocusRequest,
    isOverlaySelect,
    isMobile,
    searchPlaceholder,
    controlledFilterSidebarState,
    effectiveFilterSidebarMode,
    shouldDockFiltersInline,
    isTouchDevice,
    shouldHideDashboardActionLabels,
    isSingleColumnDashboard,
    isMobileSelectionAction,
    effectiveToggleFilters,
    hasImportableDraftUrls,
    dashboardViewType,
    shouldPadMobileDashboardResultsForFooter,
    currentUserId,
    searchResultDateFormat,
    sharedAssetUserId,
    dashboardCardViewType,
    isPhoneDashboardPreview,
    isMobileOverlaySelect,
  };
};
