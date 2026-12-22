import type { Props } from ".";
import type { SidebarPageContext } from "./use-sidebar-page-context";
import type { SidebarLogicAndSettings } from "./use-sidebar-logic-and-settings";
import type { SidebarTranscriptAndPointerEffects } from "./use-sidebar-transcript-and-pointer-effects";
import type { SidebarDisplayState } from "./sidebar-display-state";
import type { SidebarActionRibbonModel } from "./use-sidebar-action-ribbon-model";
import type { SidebarMobileBrowserState } from "./use-sidebar-mobile-browser-state";
import {
  MobileBrowserTopBarLeftAction,
  MobileBrowserTopBarRightAction,
} from "./mobile-browser-top-bar-actions";
import { MobileTagPicker } from "./mobile-tag-picker";
import { buildPhoneShellActionConfigs } from "./phone-shell-action-configs";
import { PhoneShellMenuContent } from "./sidebar-account-menu";
import { SidebarContentPanel } from "./sidebar-content-panel";
import { getDashboardInitialRouteForSidebarState } from "../../utils/sidebar-open-request";
import { normalizeComparableUrl } from "../../utils/sidebar-url";
import { getOverlayStackZIndex } from "@/features/core/utils/overlay-stack";

export const buildSidebarSurfaceContent = (
  props: Props,
  page: SidebarPageContext,
  logics: SidebarLogicAndSettings,
  transcript: SidebarTranscriptAndPointerEffects,
  display: SidebarDisplayState,
  ribbon: SidebarActionRibbonModel,
  mobile: SidebarMobileBrowserState,
) => {
  const {
    globalState,
    colorTheme,
    user,
    currentContentEntity,
    pageLocation,
    viewportHeight,
    useMobileActionBarLayout,
    shouldUsePhoneShell,
  } = page;
  const {
    logic,
    state,
    isObsidianHost,
    includeBottomSafeArea,
    viewLogic,
    viewState,
    sidebarOverlayId,
  } = logics;
  const { shouldShowTranscriptAction, transcriptReaderContent } = transcript;
  const {
    effectiveWidth,
    isFloating,
    effectiveDisplayMode,
    isContentViewerRoute,
  } = display;
  const { isPageSaved, buttonConfigs, currentThemePreference } = ribbon;
  const {
    isTagPickerSidebarOpen,
    isSidebarOpen,
    isStandardSidebarOpen,
    canToggleInPageDisplayMode,
    canPickLayout,
    isMobileBrowserSidebarHidden,
    shouldRenderMobileBrowserTopBar,
    effectivePhoneShellAdapter,
    shouldShowMobileActionBarRail,
  } = mobile;

  const prevSidebarOpen = viewState.previousSidebarOpen;
  const shouldAnimateSidebar =
    prevSidebarOpen !== null && prevSidebarOpen !== isSidebarOpen;
  let sidebarOverlayZIndex: number | undefined;
  if (effectiveDisplayMode === "overlay" && !isObsidianHost) {
    const overlayIds = globalState.overlayIds;
    sidebarOverlayZIndex = getOverlayStackZIndex(
      overlayIds.indexOf(sidebarOverlayId),
      overlayIds.length,
    );
  }

  const dashboardInitialRoute =
    state.mode === "sidebar"
      ? getDashboardInitialRouteForSidebarState(state.tab, state.queryMode)
      : undefined;

  // The mobile action bar rail is the Dashboard's own action bar, so it mounts while the rail shows.
  const shouldRenderDashboard =
    viewState.hasMountedDashboard ||
    (shouldShowMobileActionBarRail && props.showContentLoadingState !== true);

  const sidebarContent = (
    <SidebarContentPanel
      dashboardProps={props}
      showContentLoadingState={props.showContentLoadingState}
      shouldRenderDashboard={shouldRenderDashboard}
      isFloating={isFloating}
      effectiveWidth={effectiveWidth}
      viewportHeight={viewportHeight}
      useMobileActionBarLayout={useMobileActionBarLayout}
      viewLogic={viewLogic}
      logic={logic}
      isStandardSidebarOpen={isStandardSidebarOpen}
      shouldUsePhoneShell={shouldUsePhoneShell}
      defaultSearchContentScope={effectivePhoneShellAdapter?.defaultSearchScope}
      dashboardInitialRoute={dashboardInitialRoute}
      initialDashboardEventBatch={state.initialDashboardEventBatch}
      portalRoot={props.portalRoot}
      canToggleSideBySide={canToggleInPageDisplayMode && !canPickLayout}
      canCloseSidebar={props.hideDashboardSidebarCloseAction !== true}
      canPickLayout={canPickLayout}
      effectiveDisplayMode={effectiveDisplayMode}
      shouldShowTranscriptAction={shouldShowTranscriptAction}
      transcriptReaderContent={transcriptReaderContent}
      isContentViewerRoute={isContentViewerRoute}
      dashboardHeaderActions={props.dashboardHeaderActions}
    />
  );

  const mobileBrowserTopBarLeftAction = shouldRenderMobileBrowserTopBar ? (
    <MobileBrowserTopBarLeftAction
      onBack={() => props.mobileBrowserNavigation?.onBack()}
    />
  ) : null;
  const mobileBrowserTopBarRightAction = shouldRenderMobileBrowserTopBar ? (
    <MobileBrowserTopBarRightAction
      isMobileBrowserSidebarHidden={isMobileBrowserSidebarHidden}
      viewLogic={viewLogic}
    />
  ) : null;

  const phoneShellActionConfigs = buildPhoneShellActionConfigs({
    buttonConfigs,
    hasSummaryAction: effectivePhoneShellAdapter?.openSummary != null,
    isStandardSidebarOpen,
    isTagPickerSidebarOpen,
    isPageSaved,
    state,
  });

  const mobileTagPickerContent = (
    <MobileTagPicker
      // The sheet keeps its content, and a search belongs to one page. Saving changes the entity id, not the URL.
      key={normalizeComparableUrl(pageLocation.pageHref)}
      contentEntityId={currentContentEntity?.id}
      includeBottomSafeArea={includeBottomSafeArea}
      onClose={viewLogic.closeTagPickerForMobileSidebar}
    />
  );

  const phoneShellMenuContent = (
    <PhoneShellMenuContent
      accountMenu={props.uiCapabilities.accountMenu}
      viewLogic={viewLogic}
      currentThemePreference={currentThemePreference}
      featurebaseJwtToken={user?.featurebaseJwtToken}
      helpTheme={colorTheme}
      globalLogic={props.globalLogic}
    />
  );

  return {
    sidebarOverlayZIndex,
    sidebarContent,
    mobileBrowserTopBarLeftAction,
    mobileBrowserTopBarRightAction,
    phoneShellActionConfigs,
    mobileTagPickerContent,
    phoneShellMenuContent,
  };
};

export type SidebarSurfaceContent = ReturnType<
  typeof buildSidebarSurfaceContent
>;
