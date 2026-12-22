import { DashboardSharedSidebarColumn } from "./layout/dashboard-shared-sidebar-column";
import { type CSSProperties } from "react";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { DashboardActionBar } from "./action-bar";
import { DashboardMobileActionFooter } from "./dashboard-mobile-action-footer";
import { lazySurface } from "@/features/global-ui-state/ui/full-screen-overlay/lazy-surface";
import type { DashboardInnerProps } from "../types";
import { DASHBOARD_COLUMN_RESIZE_HANDLE_WIDTH } from "../utils/dashboard-layout-constants";
import { OpenSearchResultSurfaceContext } from "@/features/search/ui/search-container/open-search-result";
import { DashboardInnerOverlays } from "./overlays/dashboard-inner-overlays";
import { useDashboardInnerRouteState } from "./state/use-dashboard-inner-route-state";
import { useDashboardInnerOverlayState } from "./state/use-dashboard-inner-overlay-state";
import { createDashboardColumnSidebarConfig } from "./routes/dashboard-column-sidebar-config";
import { createDashboardRouteSurfaceRenderers } from "./routes/dashboard-route-surface-rendering";

const DashboardLandingDemoBanner = lazySurface(
  async () =>
    (await import("./layout/dashboard-landing-demo-banner"))
      .DashboardLandingDemoBanner,
);
const DashboardFileDropOverlay = lazySurface(
  async () =>
    (await import("./overlays/dashboard-file-drop-overlay"))
      .DashboardFileDropOverlay,
);
export const DashboardInner = (props: DashboardInnerProps) => {
  const routeModel = useDashboardInnerRouteState(props);
  const overlayModel = useDashboardInnerOverlayState({ props, routeModel });
  const sidebars = createDashboardColumnSidebarConfig({
    routeModel,
    overlayModel,
  });
  const surfaces = createDashboardRouteSurfaceRenderers({
    props,
    routeModel,
    overlayModel,
    sidebars,
  });
  const {
    uiContext,
    deviceInfo,
    isSidebarDashboard,
    dashboardContext,
    dashboardOverlaySidebarPosition,
    dashboardViewType,
    isMobilePhone,
    shouldUseSingleRouteLayout,
    hasMobileTopBar,
    logic,
    state,
    columnsLogic,
    askSearchMode,
    primaryColumn,
    secondaryColumn,
    isResizing,
    activeSidebarRoute,
    shouldShowDashboardSidebar,
    shouldRenderNotesAsRoute,
    shouldRenderNotesAsSheet,
    legalPageQuery,
    hasInstalledExtension,
  } = routeModel;
  const {
    overlaysLogic,
    sideColumnWidth,
    effectiveActiveSidebarMode,
    shouldForceActiveSidebarOverlay,
    activeActionModes,
    effectiveIsActiveSidebarDockedInline,
    setDashboardContainerElement,
    selectUnifiedMode,
    openSettingsRoute,
    openViewsEditorOverlay,
    dashboardWidth,
    dashboardHeight,
    actionBarActiveRoute,
    closeActiveSidebarRoute,
    isFileDropOverlayOpen,
    handleFileDrop,
    handleFileDragEnter,
    handleFileDragOver,
    handleFileDragLeave,
    openFileDropOverlay,
    closeFileDropOverlay,
    openFilePicker,
    handleFilePickerChange,
    setFilePickerInput,
  } = overlayModel;
  const {
    setSurfaceStackElement,
    sharedSidebarColumn,
    renderSecondaryColumnSidebarOverlay,
    searchFilterRailSidebarState,
  } = sidebars;
  const {
    renderNotesRouteSurface,
    renderedRouteOrder,
    renderStackRouteSurface,
  } = surfaces;
  return (
    <OpenSearchResultSurfaceContext.Provider
      value={{ displayContext: "dashboard", dashboardViewType }}
    >
      <div
        onDragEnter={handleFileDragEnter}
        onDragOver={handleFileDragOver}
        onDragLeave={handleFileDragLeave}
        onDrop={handleFileDrop}
        ref={setDashboardContainerElement}
        className={cn(
          "flex relative isolate w-(--dashboard-container-width) h-(--dashboard-container-height) box-border text-foreground overflow-hidden",
          dashboardContext === "sidebar" ? "flex-row-reverse" : "flex-row",
        )}
        style={
          {
            "--dashboard-container-width": `${dashboardWidth || "100vw"}`,
            "--dashboard-container-height": `${dashboardHeight || "100dvh"}`,
            paddingTop: props.isLandingDemoBannerVisible
              ? isMobilePhone
                ? "64px"
                : "48px"
              : undefined,
            ...(isResizing
              ? {
                  userSelect: "none" as const,
                  cursor: "ew-resize" as const,
                }
              : {}),
          } as CSSProperties
        }
      >
        {!(isSidebarDashboard && props.hideActionBar) && (
          <div
            data-testid="dashboard-dotted-background"
            className={
              "absolute inset-0 pointer-events-none -z-1 bg-background"
            }
          />
        )}
        {props.isLandingDemoBannerVisible ? (
          <DashboardLandingDemoBanner
            isSignupPending={props.isLandingDemoSignupPending}
            onSignup={props.onLandingDemoSignup}
          />
        ) : null}
        {props.hideActionBar !== true &&
          (dashboardContext === "sidebar" || !shouldUseSingleRouteLayout) && (
            <DashboardActionBar
              activeMode={askSearchMode}
              activeModes={activeActionModes}
              activeRoute={actionBarActiveRoute}
              legalPageQuery={legalPageQuery}
              onCloseActiveSidebarRoute={
                activeSidebarRoute != null ? closeActiveSidebarRoute : undefined
              }
              onOpenSettings={() => openSettingsRoute()}
              onOpenFileDropOverlay={openFileDropOverlay}
              onCreateView={() =>
                openViewsEditorOverlay({
                  createDraft: {},
                })
              }
              onLogout={() => logic.logout()}
              onCloseMode={columnsLogic.closeUnifiedMode}
              onSelectMode={selectUnifiedMode}
              canOpenSideColumn={!shouldUseSingleRouteLayout}
              isMobile={isMobilePhone}
              shouldUseMobileSafeArea={
                isMobilePhone || deviceInfo.presentation === "touch"
              }
              hasInstalledExtension={hasInstalledExtension}
              context={dashboardContext}
              showAskAction={dashboardContext === "sidebar"}
              showAddContentAction
              searchFilterSidebar={
                searchFilterRailSidebarState != null
                  ? {
                      isOpen: searchFilterRailSidebarState.isOpen,
                      onToggleOpen: searchFilterRailSidebarState.onToggleOpen,
                    }
                  : undefined
              }
              sidebarShellState={
                props.sidebarShellState
                  ? {
                      ...props.sidebarShellState,
                      headerActions:
                        props.sidebarShellState.headerActions ??
                        props.sidebarHeaderActions,
                    }
                  : undefined
              }
            />
          )}
        {(state.isFileDragActive || isFileDropOverlayOpen) && (
          <DashboardFileDropOverlay
            shadowRoot={uiContext.shadowRoot}
            isDragActive={state.isFileDragActive}
            isOpen={isFileDropOverlayOpen}
            dashboardContext={dashboardContext}
            isMobilePhone={isMobilePhone}
            filePickerInputHolder={setFilePickerInput}
            onClose={closeFileDropOverlay}
            onOpenFilePicker={openFilePicker}
            onFilePickerChange={handleFilePickerChange}
            onDragEnter={handleFileDragEnter}
            onDragOver={handleFileDragOver}
            onDragLeave={handleFileDragLeave}
            onDrop={handleFileDrop}
          />
        )}
        <div
          className={"relative flex min-h-0 min-w-0 flex-1 overflow-hidden"}
          style={
            {
              // The mobile top bar floats over the routes without a background. Search results and the AI chat slide
              // under it and offset their own start; every other route starts below it.
              paddingTop:
                hasMobileTopBar &&
                !(["search", "agent-chat"] as const).some(
                  (route) =>
                    route ===
                    (shouldRenderNotesAsSheet
                      ? primaryColumn
                      : state.activeRoute),
                )
                  ? "calc(60px + env(safe-area-inset-top, 0px))"
                  : undefined,
              // In the reader sidebar the icon rail sits on the right, so an overlay sidebar on the left keeps the 10px edge gap.
              ...(dashboardContext === "sidebar"
                ? {
                    "--memex-dashboard-overlay-sidebar-left-offset": "10px",
                  }
                : {}),
            } as CSSProperties
          }
        >
          {shouldShowDashboardSidebar && (
            <DashboardSharedSidebarColumn
              filterPosition={dashboardOverlaySidebarPosition}
              isOpen={state.activeSidebarIsOpen}
              mode={effectiveActiveSidebarMode}
              isDockedInline={effectiveIsActiveSidebarDockedInline}
              width={state.activeSidebarWidth}
              isResizing={isResizing}
              shouldAnimate={state.activeSidebarShouldAnimate}
              outsideClickLayerTestId={
                sharedSidebarColumn === "agent-chat"
                  ? "ai-chat-history-sidebar-outside-click-layer"
                  : "search-filter-sidebar-outside-click-layer"
              }
              hostRef={overlaysLogic.dashboardSidebarHost.attach}
              onToggleOpen={
                shouldForceActiveSidebarOverlay
                  ? columnsLogic.toggleActiveSidebarOverlay
                  : logic.toggleActiveSidebarInCurrentMode
              }
              onToggleMode={
                shouldForceActiveSidebarOverlay || isMobilePhone
                  ? undefined
                  : logic.toggleActiveSidebarMode
              }
              onMouseEnter={logic.markActiveSidebarPointerEntered}
              onMouseLeave={
                effectiveActiveSidebarMode === "overlay"
                  ? logic.closeActiveSidebarOverlayPreview
                  : undefined
              }
              onWidthChange={logic.setActiveSidebarWidth}
              onResizeStart={() => columnsLogic.setIsResizing(true)}
              onResizeEnd={(width) => {
                logic.persistActiveSidebarWidth(width);
                columnsLogic.setIsResizing(false);
              }}
            />
          )}
          <div
            data-testid="dashboard-surface-stack"
            ref={setSurfaceStackElement}
            className={
              "relative flex-auto w-full min-w-0 min-h-0 overflow-hidden"
            }
          >
            {renderedRouteOrder.map(renderStackRouteSurface)}
            {secondaryColumn != null &&
              renderSecondaryColumnSidebarOverlay(secondaryColumn)}
            {secondaryColumn != null && (
              <div
                aria-label="Resize dashboard columns"
                data-testid="dashboard-column-resize-handle"
                role="separator"
                tabIndex={0}
                onPointerDown={columnsLogic.startColumnResize}
                className={
                  "absolute top-0 bottom-0 right-(--dashboard-column-resize-handle-right) w-(--dashboard-column-resize-handle-width) z-3 cursor-ew-resize touch-none flex items-stretch justify-center"
                }
                style={
                  {
                    "--dashboard-column-resize-handle-right": `${`${sideColumnWidth}px`}`,
                    "--dashboard-column-resize-handle-width": `${DASHBOARD_COLUMN_RESIZE_HANDLE_WIDTH}px`,
                  } as CSSProperties
                }
              />
            )}
          </div>
        </div>
        {shouldUseSingleRouteLayout && dashboardContext !== "sidebar" && (
          <DashboardMobileActionFooter
            activeMode={
              shouldRenderNotesAsRoute && !shouldRenderNotesAsSheet
                ? null
                : askSearchMode
            }
            isMobileAppWebView={deviceInfo.isMobileAppWebView}
            onSelectMode={selectUnifiedMode}
            onOpenFileDropOverlay={openFileDropOverlay}
            onCreateView={() =>
              openViewsEditorOverlay({
                createDraft: {},
              })
            }
            onOpenSettings={() =>
              overlaysLogic.setIsMobileAccountMenuOpen(true)
            }
            setLeadingHostElement={overlaysLogic.mobileTopBarLeadingHost.attach}
            setTrailingHostElement={
              overlaysLogic.mobileTopBarTrailingHost.attach
            }
          />
        )}
        <DashboardInnerOverlays
          props={props}
          routeModel={routeModel}
          overlayModel={overlayModel}
          renderNotesRouteSurface={renderNotesRouteSurface}
        />
      </div>
    </OpenSearchResultSurfaceContext.Provider>
  );
};
