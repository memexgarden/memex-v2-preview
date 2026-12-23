import { Suspense, type ComponentProps, type ReactNode } from "react";
import { Spinner as LoadingIndicator } from "@/features/core/ui/coss/spinner";
import type { ReaderSidebarContent } from "@/features/reader-sidebar/types";
import { SidebarDashboard } from "./dashboard-surface";
import { FLOATING_SIDEBAR_WIDTH_PX } from "../../utils/sidebar-constants";
import { SidebarLayoutMenu } from "./sidebar-layout-menu";
import type { SidebarLogic } from "./sidebar-logic";
import type { SidebarViewPlugin } from "./sidebar-view-plugin";

type SidebarDashboardProps = ComponentProps<typeof SidebarDashboard>;

export const SidebarContentPanel = ({
  dashboardProps,
  showContentLoadingState,
  shouldRenderDashboard,
  isFloating,
  effectiveWidth,
  viewportHeight,
  useMobileActionBarLayout,
  viewLogic,
  logic,
  isStandardSidebarOpen,
  shouldUsePhoneShell,
  defaultSearchContentScope,
  dashboardInitialRoute,
  initialDashboardEventBatch,
  portalRoot,
  canToggleSideBySide,
  canCloseSidebar,
  canPickLayout,
  effectiveDisplayMode,
  shouldShowTranscriptAction,
  transcriptReaderContent,
  isContentViewerRoute,
  dashboardHeaderActions,
}: {
  dashboardProps: Omit<
    SidebarDashboardProps,
    | "context"
    | "previewViewportWidth"
    | "previewViewportHeight"
    | "forceMobile"
    | "initialRouteBehavior"
    | "onSidebarRouteActivated"
    | "onSidebarRouteClosed"
    | "isSidebarRouteVisible"
    | "isSidebarRouteActivityVisible"
    | "hideActionBar"
    | "defaultSearchContentScope"
    | "initialRoute"
    | "initialEventBatch"
    | "onOpenDashboard"
    | "portalRoot"
    | "sidebarShellState"
    | "sidebarHeaderActions"
  >;
  showContentLoadingState: boolean | undefined;
  shouldRenderDashboard: boolean;
  isFloating: boolean;
  effectiveWidth: number;
  viewportHeight: number;
  useMobileActionBarLayout: boolean;
  viewLogic: SidebarViewPlugin;
  logic: SidebarLogic;
  isStandardSidebarOpen: boolean;
  shouldUsePhoneShell: boolean;
  defaultSearchContentScope: SidebarDashboardProps["defaultSearchContentScope"];
  dashboardInitialRoute: SidebarDashboardProps["initialRoute"];
  initialDashboardEventBatch: SidebarDashboardProps["initialEventBatch"];
  portalRoot: HTMLElement | undefined;
  canToggleSideBySide: boolean;
  canCloseSidebar: boolean;
  canPickLayout: boolean;
  effectiveDisplayMode: "overlay" | "sidepanel";
  shouldShowTranscriptAction: boolean;
  transcriptReaderContent: ReaderSidebarContent | undefined;
  isContentViewerRoute: boolean;
  dashboardHeaderActions: ReactNode;
}) => (
  <div
    className={"flex-1 min-h-0 relative isolate overflow-hidden"}
    aria-busy={showContentLoadingState === true}
  >
    {shouldRenderDashboard && (
      <Suspense
        fallback={
          <div
            className={"absolute inset-0 grid place-items-center"}
            role="status"
            aria-label="Loading"
          >
            <LoadingIndicator />
          </div>
        }
      >
        <SidebarDashboard
          {...dashboardProps}
          context="sidebar"
          previewViewportWidth={
            isFloating ? FLOATING_SIDEBAR_WIDTH_PX : effectiveWidth
          }
          previewViewportHeight={viewportHeight}
          forceMobile={useMobileActionBarLayout}
          initialRouteBehavior={
            useMobileActionBarLayout ? "actionBarOnly" : "default"
          }
          onSidebarRouteActivated={
            viewLogic.handleDashboardSidebarRouteActivated
          }
          onSidebarRouteClosed={viewLogic.handleDashboardSidebarRouteClosed}
          isSidebarRouteVisible={
            useMobileActionBarLayout ? isStandardSidebarOpen : true
          }
          isSidebarRouteActivityVisible={isStandardSidebarOpen}
          hideActionBar={shouldUsePhoneShell || isFloating}
          defaultSearchContentScope={defaultSearchContentScope}
          initialRoute={dashboardInitialRoute}
          initialEventBatch={initialDashboardEventBatch}
          onOpenDashboard={logic.openDashboard}
          portalRoot={portalRoot}
          sidebarShellState={{
            canToggleSideBySide,
            canCloseSidebar,
            displayMode: effectiveDisplayMode,
            canShowTranscript: shouldShowTranscriptAction,
            transcriptContent: transcriptReaderContent,
            showBlockPageAction: !isContentViewerRoute,
            showSavePageAction: !isContentViewerRoute,
          }}
          sidebarHeaderActions={
            canPickLayout ? (
              <SidebarLayoutMenu
                value={
                  effectiveDisplayMode === "overlay" ? "overlay" : "sideBySide"
                }
                onSelect={viewLogic.selectSidebarLayout}
                surface="rail"
                portalRoot={portalRoot}
              />
            ) : (
              dashboardHeaderActions
            )
          }
        />
      </Suspense>
    )}
    {showContentLoadingState === true && (
      <div
        className={
          "absolute inset-0 z-2 grid place-items-center min-h-full h-full bg-background"
        }
        role="status"
        aria-label="Waiting for content entity data"
        data-testid="sidebar-content-loading"
      />
    )}
  </div>
);
