import { getDashboardColumnsInputs } from "../routes/dashboard-columns-inputs";
import { useDashboardRoutes } from "../routes/use-dashboard-routes";
import { useDashboardBootEffects } from "./use-dashboard-boot-effects";
import { getDashboardRouteVisibility } from "./use-dashboard-route-visibility";
import { useLogic } from "@/features/core/logic/use-logic";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { DashboardLogic, type DashboardProps } from "../dashboard-logic";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import { getDashboardLoadBenchmark } from "@/features/core/utils/dashboard-load-benchmark";
import { getDashboardViewState } from "../../utils/get-dashboard-view-state";
import { EXTENSION_ONBOARDING_STARTED_PROGRESS_ID } from "@app/common/features/core/utils/onboarding/onboarding-tutorial-urls";
import { isOnboardingOverlayHidden } from "@app/common/features/core/utils/onboarding/onboarding-path";
import { useUICapabilities } from "@/features/core/live/ui/ui-capabilities";
import type { DashboardInnerProps } from "../../types";
import { DASHBOARD_SINGLE_ROUTE_MAX_WIDTH } from "../../utils/dashboard-layout-constants";
import { getDashboardViewportSize } from "../../utils/dashboard-initial-layout";

export function useDashboardInnerRouteState(props: DashboardInnerProps) {
  const globalState = useLogicState(props.globalLogic);
  const currentContentEntityId = globalState.currentContentEntity;
  const uiContext = useUIContext();
  const benchmark = getDashboardLoadBenchmark();
  const {
    kindleImport,
    search: { createSelectionController },
  } = useUICapabilities();
  const deviceInfo = props.deviceInfo;
  const isSidebarDashboard = props.context === "sidebar";
  const dashboardContext = props.context ?? "dashboard";
  const dashboardOverlaySidebarPosition: "left" | "right" = "left";
  const isForceMobile = props.forceMobile === true;
  const viewportSize = getDashboardViewportSize({
    deviceInfo,
    previewViewportHeight: props.previewViewportHeight,
    previewViewportWidth: props.previewViewportWidth,
  });
  const { orientation: dashboardOrientation, viewType: dashboardViewType } =
    getDashboardViewState({
      deviceInfo,
      forceMobile: isForceMobile,
      viewportHeight: viewportSize.height,
      viewportWidth: viewportSize.width,
    });
  const isMobilePhone = dashboardViewType === "mobilePhone";
  const isNativeDesktopPresentation =
    deviceInfo.isMobileAppWebView && deviceInfo.presentation === "web";
  const shouldUseSingleRouteLayout =
    !isNativeDesktopPresentation &&
    viewportSize.width < DASHBOARD_SINGLE_ROUTE_MAX_WIDTH;
  // On a narrow web dashboard the add/Library/menu bar sits at the top and the search toolbar at the bottom.
  const hasMobileTopBar =
    shouldUseSingleRouteLayout && dashboardContext !== "sidebar";
  const shouldUseReferenceSearchMobileSheet =
    shouldUseSingleRouteLayout && dashboardContext !== "sidebar";
  const initialPrimaryColumn = props.initialSurfaceLayoutState.primaryColumn;
  const initialSecondaryColumn = shouldUseSingleRouteLayout
    ? null
    : props.initialSurfaceLayoutState.secondaryColumn;
  const initialFocusedColumn =
    props.initialSurfaceLayoutState.focusedColumn === initialPrimaryColumn ||
    props.initialSurfaceLayoutState.focusedColumn === initialSecondaryColumn
      ? props.initialSurfaceLayoutState.focusedColumn
      : initialPrimaryColumn;
  const columnsInputs = getDashboardColumnsInputs({
    props,
    dashboardContext,
    layout: {
      isMobilePhone,
      viewportWidth: viewportSize.width,
      shouldUseSingleRouteLayout,
      initialPrimaryColumn,
      initialSecondaryColumn,
      initialFocusedColumn,
    },
  });
  const ownedLogicInputs6: DashboardProps = {
    ...props,
    dashboardViewType,
    initialActiveSidebarState: props.initialActiveSidebarState,
    initialDashboardSideColumnWidth: props.initialDashboardSideColumnWidth,
    initialRoute: props.initialRoute,
    currentUserId: props.userId,
    columns: columnsInputs,
  };
  const { logic, state } = useLogic({
    LogicClass: DashboardLogic,
    deps: {
      services: props.services,
      bgModules: props.bgModules,
      storage: props.storage,
      globalLogic: props.globalLogic,
    },
    inputs: ownedLogicInputs6,
  });
  const {
    columnsLogic,
    columnsState,
    navigationLogic,
    navigationState,
    openersLogic,
    openersState,
  } = useDashboardRoutes({
    props,
    logic,
    dashboardContext,
    createSelectionController,
    isMobilePhone,
    shouldUseSingleRouteLayout,
    opensSearchColumnOnMount: columnsInputs.opensSearchColumnOnMount,
  });
  const {
    askSearchMode,
    primaryColumn,
    secondaryColumn,
    isResizing,
    mountedRouteOrder,
    hasResolvedInitialRoute,
    activeSidebarRoute,
    secondaryColumnSidebarOpenColumn,
    isSettingsOverlayRequested,
    shouldForceNotesRoutePresentation,
  } = columnsState;
  const {
    searchQuerySeed,
    searchViewFilterSeed,
    searchLibrarySourceSeed,
    searchResetSeed,
    searchDefinitionSeed,
    focusSearchInputRequestKey,
    activeAgentSessionId,
    searchSelectionController,
  } = navigationState;
  const {
    isViewsEditorHostMounted,
    viewsRouteOpenRequest,
    settingsSearchQuery,
    settingsInitialRoute,
    transcriptContent,
  } = openersState;
  const {
    selectedOverlayTitleContentId,
    shouldPreserveHiddenSidebarRoutes,
    isSidebarRouteSurfaceVisible,
    shouldUseDashboardSettingsOverlaySheet,
    visibleActiveRoute,
    shouldRenderSettingsAsMobileOverlay,
    shouldShowDashboardSidebar,
    selectedNotesContentId,
    shouldRenderNotesAsRoute,
    shouldRenderNotesAsSheet,
    shouldRenderTranscriptAsRoute,
    activeOverlayType,
    canConsumeDashboardBack,
    legalPageQuery,
  } = getDashboardRouteVisibility({
    dashboardContext,
    props,
    state,
    activeSidebarRoute,
    shouldUseSingleRouteLayout,
    shouldForceNotesRoutePresentation,
    deviceInfo,
    isSettingsOverlayRequested,
    transcriptContent,
    currentContentEntityId,
  });
  const {
    selectedOverlayContentTitle,
    hasInstalledExtension,
    hasCompletedFirstFrame,
    kindleImportContentEntitySet,
  } = useDashboardBootEffects({
    kindleImport,
    props,
    selectedOverlayTitleContentId,
    benchmark,
    initialColumns: initialSecondaryColumn
      ? [initialPrimaryColumn, initialSecondaryColumn]
      : [initialPrimaryColumn],
    isSearchActive:
      visibleActiveRoute === "search" ||
      (!shouldUseSingleRouteLayout &&
        (primaryColumn === "search" || secondaryColumn === "search")),
    // The mobile top bar opens the sheet; else the action bar has the popup.
    accountMenuVariant: hasMobileTopBar
      ? "sheet"
      : props.hideActionBar === true
        ? null
        : "popup",
  });
  const onboardingPath = globalState.user?.onboardingPath;
  const shouldShowOnboardingResumeOverlay =
    dashboardContext !== "sidebar" &&
    onboardingPath?.progress?.[EXTENSION_ONBOARDING_STARTED_PROGRESS_ID] !=
      null &&
    onboardingPath.progress.questionnaire != null &&
    onboardingPath.progress.onboarding_complete == null &&
    onboardingPath.status !== "aborted" &&
    !isOnboardingOverlayHidden(onboardingPath) &&
    hasInstalledExtension;
  return {
    currentContentEntityId,
    uiContext,
    deviceInfo,
    isSidebarDashboard,
    dashboardContext,
    dashboardOverlaySidebarPosition,
    isForceMobile,
    viewportSize,
    dashboardOrientation,
    dashboardViewType,
    isMobilePhone,
    shouldUseSingleRouteLayout,
    hasMobileTopBar,
    shouldUseReferenceSearchMobileSheet,
    initialFocusedColumn,
    logic,
    state,
    columnsLogic,
    navigationLogic,
    openersLogic,
    askSearchMode,
    primaryColumn,
    secondaryColumn,
    isResizing,
    mountedRouteOrder,
    hasResolvedInitialRoute,
    activeSidebarRoute,
    secondaryColumnSidebarOpenColumn,
    searchQuerySeed,
    searchViewFilterSeed,
    searchLibrarySourceSeed,
    searchResetSeed,
    searchDefinitionSeed,
    focusSearchInputRequestKey,
    activeAgentSessionId,
    searchSelectionController,
    isViewsEditorHostMounted,
    viewsRouteOpenRequest,
    settingsSearchQuery,
    settingsInitialRoute,
    transcriptContent,
    shouldUseDashboardSettingsOverlaySheet,
    visibleActiveRoute,
    shouldRenderSettingsAsMobileOverlay,
    shouldShowDashboardSidebar,
    selectedNotesContentId,
    shouldRenderNotesAsRoute,
    shouldRenderNotesAsSheet,
    shouldRenderTranscriptAsRoute,
    activeOverlayType,
    canConsumeDashboardBack,
    legalPageQuery,
    selectedOverlayContentTitle,
    hasInstalledExtension,
    hasCompletedFirstFrame,
    kindleImportContentEntitySet,
    shouldShowOnboardingResumeOverlay,
  };
}

export type DashboardInnerRouteState = ReturnType<
  typeof useDashboardInnerRouteState
>;
