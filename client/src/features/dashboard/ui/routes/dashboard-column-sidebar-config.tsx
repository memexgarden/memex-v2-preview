import {
  getDashboardColumnSidebarTarget,
  getDashboardSurfacePlacement,
} from "./dashboard-route-layout";
import { DashboardSecondaryColumnSidebarOverlay } from "../layout/dashboard-secondary-column-sidebar-overlay";
import { type ControlledDashboardSidebarState } from "../dashboard-search-surface";
import { ColumnType } from "../../utils/dashboard-persisted-layout";
import { type DashboardStackRoute } from "../../utils/dashboard-route-url";
import type { DashboardInnerRouteState } from "../state/use-dashboard-inner-route-state";
import type { DashboardInnerOverlayState } from "../state/use-dashboard-inner-overlay-state";

export function createDashboardColumnSidebarConfig({
  routeModel,
  overlayModel,
}: {
  routeModel: DashboardInnerRouteState;
  overlayModel: DashboardInnerOverlayState;
}) {
  const {
    dashboardContext,
    dashboardOverlaySidebarPosition,
    isMobilePhone,
    shouldUseSingleRouteLayout,
    logic,
    state,
    columnsLogic,
    primaryColumn,
    secondaryColumn,
    secondaryColumnSidebarOpenColumn,
    visibleActiveRoute,
    shouldRenderSettingsAsMobileOverlay,
    shouldShowDashboardSidebar,
    shouldRenderNotesAsSheet,
  } = routeModel;
  const {
    overlaysLogic,
    sideColumnWidth,
    effectiveActiveSidebarMode,
    shouldForceActiveSidebarOverlay,
    focusedColumn,
    dashboardSidebarHostElement,
    secondaryColumnSidebarHostElement,
  } = overlayModel;
  const surfacePlacementParams = {
    dashboardContext,
    visibleActiveRoute,
    shouldUseSingleRouteLayout,
    shouldRenderSettingsAsMobileOverlay,
    shouldRenderNotesAsSheet,
    primaryColumn,
    secondaryColumn,
  };
  const getSurfacePlacement = (route: DashboardStackRoute) =>
    getDashboardSurfacePlacement(route, surfacePlacementParams);
  const controlledSidebarState: ControlledDashboardSidebarState = {
    isOpen: state.activeSidebarIsOpen,
    mode: isMobilePhone ? "overlay" : effectiveActiveSidebarMode,
    width: state.activeSidebarWidth,
    onPreviewOpen: logic.previewActiveSidebarOverlay,
    onToggleLocked: logic.toggleActiveSidebarLocked,
    onToggleOpen: shouldForceActiveSidebarOverlay
      ? columnsLogic.toggleActiveSidebarOverlay
      : logic.toggleActiveSidebarInCurrentMode,
    onMouseEnter: logic.markActiveSidebarPointerEntered,
    onMouseLeave:
      effectiveActiveSidebarMode === "overlay"
        ? logic.closeActiveSidebarOverlayPreview
        : undefined,
  };
  const {
    setSurfaceStackElement,
    openSecondaryColumnSidebarPreview,
    toggleSecondaryColumnSidebar,
    markSecondaryColumnSidebarPointerEntered,
    closeSecondaryColumnSidebarOverlayPreview,
  } = columnsLogic;
  const getSecondaryColumnSidebarState = (
    type: ColumnType,
  ): ControlledDashboardSidebarState => ({
    isOpen: secondaryColumnSidebarOpenColumn === type,
    mode: "overlay",
    onPreviewOpen: () => openSecondaryColumnSidebarPreview(type),
    onToggleLocked: () => toggleSecondaryColumnSidebar(type),
    onToggleOpen: () => toggleSecondaryColumnSidebar(type),
    onMouseEnter: () => markSecondaryColumnSidebarPointerEntered(type),
    onMouseLeave: () => closeSecondaryColumnSidebarOverlayPreview(type),
  });
  const sharedSidebarColumn =
    secondaryColumn == null ? focusedColumn : primaryColumn;
  const getColumnSidebarConfig = (type: ColumnType) => {
    const target = getDashboardColumnSidebarTarget(type, {
      shouldShowDashboardSidebar,
      activeRoute: state.activeRoute,
      primaryColumn,
      secondaryColumn,
      focusedColumn,
    });
    return target === "secondary"
      ? {
          controlledState: getSecondaryColumnSidebarState(type),
          hostElement: secondaryColumnSidebarHostElement,
        }
      : target === "shared"
        ? {
            controlledState: controlledSidebarState,
            hostElement: dashboardSidebarHostElement,
          }
        : { controlledState: undefined, hostElement: null };
  };
  const renderSecondaryColumnSidebarOverlay = (type: ColumnType) => {
    if (
      !shouldShowDashboardSidebar ||
      secondaryColumn == null ||
      type !== secondaryColumn
    ) {
      return null;
    }
    return (
      <DashboardSecondaryColumnSidebarOverlay
        type={type}
        isOpen={secondaryColumnSidebarOpenColumn === type}
        sideColumnWidth={sideColumnWidth}
        filterPosition={dashboardOverlaySidebarPosition}
        shouldAnimate={state.activeSidebarShouldAnimate}
        hostRef={overlaysLogic.secondaryColumnSidebarHost.attach}
        onToggleOpen={() => toggleSecondaryColumnSidebar(type)}
        onMouseEnter={() => markSecondaryColumnSidebarPointerEntered(type)}
        onMouseLeave={() => closeSecondaryColumnSidebarOverlayPreview(type)}
      />
    );
  };
  const searchFilterRailSidebarState =
    dashboardContext !== "sidebar" && !shouldUseSingleRouteLayout
      ? getColumnSidebarConfig("search").controlledState
      : undefined;
  return {
    getSurfacePlacement,
    controlledSidebarState,
    setSurfaceStackElement,
    sharedSidebarColumn,
    getColumnSidebarConfig,
    renderSecondaryColumnSidebarOverlay,
    searchFilterRailSidebarState,
  };
}

export type DashboardColumnSidebarConfig = ReturnType<
  typeof createDashboardColumnSidebarConfig
>;
