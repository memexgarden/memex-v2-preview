import { ignoreSearchFiltersToggle } from "./dashboard-route-layout";
import { DashboardSearchColumnRouteSurface } from "./dashboard-search-column-route";
import { KeepAliveActivity } from "@/features/core/ui/components/keep-alive-activity";
import { ColumnType } from "../../utils/dashboard-persisted-layout";
import { lazySurface } from "@/features/global-ui-state/ui/full-screen-overlay/lazy-surface";
import type { DashboardInnerProps } from "../../types";
import { DASHBOARD_COLUMN_RESIZE_HANDLE_WIDTH } from "../../utils/dashboard-layout-constants";
import {
  type DashboardStackRoute,
  isDashboardColumnStackRoute,
} from "../../utils/dashboard-route-url";
import type { DashboardInnerRouteState } from "../state/use-dashboard-inner-route-state";
import type { DashboardInnerOverlayState } from "../state/use-dashboard-inner-overlay-state";
import type { DashboardColumnSidebarConfig } from "./dashboard-column-sidebar-config";

export const DashboardNotesRouteSurface = lazySurface(
  async () =>
    (await import("./dashboard-notes-route")).DashboardNotesRouteSurface,
);
const DashboardTranscriptRouteSurface = lazySurface(
  async () =>
    (await import("./dashboard-transcript-route"))
      .DashboardTranscriptRouteSurface,
);
export const DashboardAIChatRouteSurface = lazySurface(
  async () =>
    (await import("./dashboard-ai-chat-route")).DashboardAIChatRouteSurface,
);

export function createDashboardRouteSurfaceRenderers({
  props,
  routeModel,
  overlayModel,
  sidebars,
}: {
  props: DashboardInnerProps;
  routeModel: DashboardInnerRouteState;
  overlayModel: DashboardInnerOverlayState;
  sidebars: DashboardColumnSidebarConfig;
}) {
  const {
    currentContentEntityId,
    isSidebarDashboard,
    dashboardContext,
    dashboardOverlaySidebarPosition,
    isForceMobile,
    viewportSize,
    dashboardOrientation,
    dashboardViewType,
    isMobilePhone,
    hasMobileTopBar,
    logic,
    state,
    primaryColumn,
    secondaryColumn,
    isResizing,
    mountedRouteOrder,
    searchQuerySeed,
    searchViewFilterSeed,
    searchLibrarySourceSeed,
    searchResetSeed,
    searchDefinitionSeed,
    focusSearchInputRequestKey,
    activeAgentSessionId,
    searchSelectionController,
    transcriptContent,
    shouldRenderSettingsAsMobileOverlay,
    selectedNotesContentId,
    shouldRenderNotesAsRoute,
    shouldRenderNotesAsSheet,
    shouldRenderTranscriptAsRoute,
    selectedOverlayContentTitle,
    kindleImportContentEntitySet,
  } = routeModel;
  const {
    overlaysLogic,
    availableSurfaceStackWidth,
    sideColumnWidth,
    focusedColumn,
    openSearchRoute,
    syncAgentSessionRoute,
    openNotesOverlayOrRoute,
    openViewsEditorOverlay,
    addViewToAIChat,
    openAgentChatWithQuery,
    handleFileDrop,
  } = overlayModel;
  const {
    getSurfacePlacement,
    controlledSidebarState,
    getColumnSidebarConfig,
    searchFilterRailSidebarState,
  } = sidebars;
  const renderColumn = (type: ColumnType) => {
    const placement = getSurfacePlacement(type);
    const isFocused = type === focusedColumn;
    const sidebarConfig = getColumnSidebarConfig(type);
    if (type === "search") {
      return (
        <DashboardSearchColumnRouteSurface
          key="search"
          dashboardProps={props}
          logic={logic}
          placement={placement}
          sideColumnWidth={sideColumnWidth}
          isFocused={isFocused}
          isResizing={isResizing}
          dashboardContext={dashboardContext}
          isForceMobile={isForceMobile}
          hasMobileTopBar={hasMobileTopBar}
          topBarActionsHost={overlaysLogic.mobileTopBarTrailingHost}
          topBarLeadingHost={overlaysLogic.mobileTopBarLeadingHost}
          dashboardOrientation={dashboardOrientation}
          dashboardViewType={dashboardViewType}
          dashboardViewportWidth={viewportSize.width}
          filterPosition={dashboardOverlaySidebarPosition}
          controlledSidebarState={sidebarConfig.controlledState}
          sidebarHostElement={sidebarConfig.hostElement}
          hideSearchFilterToggleButton={searchFilterRailSidebarState != null}
          searchQuerySeed={searchQuerySeed}
          searchViewFilterSeed={searchViewFilterSeed}
          searchLibrarySourceSeed={searchLibrarySourceSeed}
          searchResetSeed={searchResetSeed}
          searchDefinitionSeed={searchDefinitionSeed}
          focusSearchInputRequestKey={focusSearchInputRequestKey}
          currentContentEntityId={
            isSidebarDashboard ? currentContentEntityId : undefined
          }
          kindleImportContentEntitySet={kindleImportContentEntitySet}
          selectionController={searchSelectionController}
          onFileDrop={handleFileDrop}
          onReferenceSearchStateChange={overlaysLogic.setReferenceSearchRequest}
          onFiltersToggle={ignoreSearchFiltersToggle}
          onOpenNotesOverlayOrRoute={openNotesOverlayOrRoute}
          onOpenViewsEditor={openViewsEditorOverlay}
          onOpenAsk={openAgentChatWithQuery}
          onAddViewToAIChat={addViewToAIChat}
        />
      );
    }
    const columnAvailableWidth =
      placement === "secondary"
        ? sideColumnWidth
        : secondaryColumn == null
          ? availableSurfaceStackWidth
          : Math.max(
              0,
              availableSurfaceStackWidth -
                sideColumnWidth -
                DASHBOARD_COLUMN_RESIZE_HANDLE_WIDTH,
            );
    return (
      <DashboardAIChatRouteSurface
        key="ai-chat"
        dashboardProps={props}
        logic={logic}
        placement={placement}
        sideColumnWidth={sideColumnWidth}
        isFocused={isFocused}
        isResizing={isResizing}
        dashboardContext={dashboardContext}
        dashboardViewType={dashboardViewType}
        isMobilePhone={isMobilePhone}
        hasMobileTopBar={hasMobileTopBar}
        topBarActionsHost={overlaysLogic.mobileTopBarTrailingHost}
        topBarLeadingHost={overlaysLogic.mobileTopBarLeadingHost}
        columnAvailableWidth={columnAvailableWidth}
        activeAgentSessionId={activeAgentSessionId}
        sidebarControlledState={sidebarConfig.controlledState}
        sidebarHostElement={sidebarConfig.hostElement}
        isSharedSidebarControlledState={
          sidebarConfig.controlledState === controlledSidebarState
        }
        onFileDrop={handleFileDrop}
        onAgentSessionChange={syncAgentSessionRoute}
        onReferenceSearchStateChange={overlaysLogic.setReferenceSearchRequest}
      />
    );
  };
  const renderNotesRouteSurface = () => {
    if (!state.showNotes || selectedNotesContentId == null) {
      return null;
    }
    return (
      <DashboardNotesRouteSurface
        key="notes"
        logic={logic}
        globalLogic={props.globalLogic}
        dashboardContext={dashboardContext}
        placement={getSurfacePlacement("notes")}
        sideColumnWidth={sideColumnWidth}
        selectedNotesContentId={selectedNotesContentId}
        selectedOverlayContentTitle={selectedOverlayContentTitle}
        dashboardViewType={dashboardViewType}
        onReferenceSearchStateChange={overlaysLogic.setReferenceSearchRequest}
        onOpenSearchRoute={openSearchRoute}
      />
    );
  };
  const renderTranscriptRouteSurface = () => (
    <DashboardTranscriptRouteSurface
      key="transcript"
      dashboardProps={props}
      placement={getSurfacePlacement("transcript")}
      sideColumnWidth={sideColumnWidth}
      transcriptContent={transcriptContent}
    />
  );
  const renderStackRoute = (route: DashboardStackRoute) =>
    isDashboardColumnStackRoute(route)
      ? renderColumn(route)
      : route === "notes"
        ? shouldRenderNotesAsSheet
          ? null
          : renderNotesRouteSurface()
        : renderTranscriptRouteSurface();
  const renderedRouteOrder = [
    ...mountedRouteOrder,
    ...(shouldRenderSettingsAsMobileOverlay &&
    !mountedRouteOrder.includes("search")
      ? (["search"] as const)
      : []),
    ...(shouldRenderNotesAsSheet && !mountedRouteOrder.includes(primaryColumn)
      ? [primaryColumn]
      : []),
    ...(shouldRenderNotesAsRoute && !mountedRouteOrder.includes("notes")
      ? (["notes"] as const)
      : []),
    ...(shouldRenderTranscriptAsRoute &&
    !mountedRouteOrder.includes("transcript")
      ? (["transcript"] as const)
      : []),
  ];
  const renderStackRouteSurface = (route: DashboardStackRoute) => {
    const surface = renderStackRoute(route);
    if (dashboardContext !== "sidebar" || surface == null) {
      return surface;
    }
    return (
      <KeepAliveActivity
        key={route}
        hidden={
          props.isSidebarRouteActivityVisible === false ||
          getSurfacePlacement(route) === "hidden"
        }
      >
        {surface}
      </KeepAliveActivity>
    );
  };
  return {
    renderNotesRouteSurface,
    renderedRouteOrder,
    renderStackRouteSurface,
  };
}
