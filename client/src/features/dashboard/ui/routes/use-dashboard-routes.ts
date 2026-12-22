import { useLogic } from "@/features/core/logic/use-logic";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import type { useUICapabilities } from "@/features/core/live/ui/ui-capabilities";
import type { DashboardDisplayContext } from "../../utils/action-bar-layout";
import type { DashboardLogic } from "../dashboard-logic";
import type { DashboardInnerProps } from "../../types";
import { DashboardRouteOpenersLogic } from "../dashboard-route-openers-logic";
import { DashboardRouteRequestsLogic } from "../dashboard-route-requests-logic";
import { DashboardSearchNavigationLogic } from "../dashboard-search-navigation-logic";

export type DashboardRoutesParams = {
  props: DashboardInnerProps;
  logic: DashboardLogic;
  dashboardContext: DashboardDisplayContext;
  createSelectionController: ReturnType<
    typeof useUICapabilities
  >["search"]["createSelectionController"];
  isMobilePhone: boolean;
  shouldUseSingleRouteLayout: boolean;
  opensSearchColumnOnMount: boolean;
};

export function useDashboardRoutes(params: DashboardRoutesParams) {
  const { props, logic, dashboardContext, shouldUseSingleRouteLayout } = params;
  const columnsLogic = logic.plugins.columns;
  const columnsState = useLogicState(columnsLogic);
  const { globalLogic, events } = props;
  const { hasConnectedAIProvider, showAISubscriptionSetupIfMissing } =
    props.uiCapabilities.aiRuntime;
  const dashboardActions = {
    hideActiveSidebar: logic.hideActiveSidebar,
    openActiveSidebarOverlay: logic.openActiveSidebarOverlay,
    setActiveRoute: logic.setActiveRoute,
    setShowAIChat: logic.setShowAIChat,
    setShowNotes: logic.setShowNotes,
    setShowSettings: logic.setShowSettings,
    showNotesForDashboardRequest: logic.showNotesForDashboardRequest,
    viewNoteForSelector: logic.viewNoteForSelector,
  };
  const columnActions = {
    activateDashboardRoute: columnsLogic.activateDashboardRoute,
    clearInactiveRouteStateForRouteSwitch:
      columnsLogic.clearInactiveRouteStateForRouteSwitch,
    readColumns: () => {
      const { primaryColumn, secondaryColumn } = columnsLogic.state;
      return { primaryColumn, secondaryColumn };
    },
    isDashboardColumnVisible: columnsLogic.isDashboardColumnVisible,
    persistDashboardSurfaceLayout: columnsLogic.persistDashboardSurfaceLayout,
    persistSingleDashboardRoute: columnsLogic.persistSingleDashboardRoute,
    setAskSearchMode: columnsLogic.setAskSearchMode,
    setIsSettingsOverlayRequested: columnsLogic.setIsSettingsOverlayRequested,
    setPrimaryColumn: columnsLogic.setPrimaryColumn,
    setShouldForceNotesRoutePresentation:
      columnsLogic.setShouldForceNotesRoutePresentation,
    showColumns: columnsLogic.showColumns,
    syncDashboardUrl: columnsLogic.syncDashboardUrl,
  };
  const { logic: navigationLogic, state: navigationState } = useLogic({
    LogicClass: DashboardSearchNavigationLogic,
    deps: {
      dashboardOwner: logic.events,
      settings: globalLogic.plugins.settings.reader,
      searchPersistence: props.bgModules.searchPersistence,
    },
    inputs: {
      dashboardContext,
      routePathPrefix: props.routePathPrefix,
      shouldUseSingleRouteLayout,
      dashboard: dashboardActions,
      columns: columnActions,
      readContentCache: () => {
        const { currentContentEntity, contentEntities } = globalLogic.state;
        return { currentContentEntity, contentEntities };
      },
      requestAiSetupIfMissing: () =>
        showAISubscriptionSetupIfMissing(globalLogic, events),
      hasConnectedAIProvider,
      showAiSetup: () =>
        globalLogic.showFullScreenOverlay(
          "ai-subscription-setup",
          undefined,
          "document-body",
          false,
          true,
          true,
        ),
      events: props.events,
      onOpenDashboard: props.onOpenDashboard,
      initialAgentSessionId: props.initialRouteThreadRequest?.agentSessionId,
      opensSearchColumnOnMount: params.opensSearchColumnOnMount,
      hasInitialSelectedDashboardView:
        props.initialSelectedDashboardViewId != null,
      defaultSearchContentScope: props.defaultSearchContentScope,
      isMobilePhone: params.isMobilePhone,
      createSelectionController: params.createSelectionController,
    },
  });
  const { logic: openersLogic, state: openersState } = useLogic({
    LogicClass: DashboardRouteOpenersLogic,
    deps: { dashboardOwner: logic.events },
    inputs: {
      dashboard: dashboardActions,
      columns: columnActions,
      navigation: {
        openSearchRoute: navigationLogic.openSearchRoute,
        openAgentChatRoute: navigationLogic.openAgentChatRoute,
      },
      dashboardContext,
      shouldUseSingleRouteLayout,
    },
  });
  useLogic({
    LogicClass: DashboardRouteRequestsLogic,
    deps: { dashboardOwner: logic.events },
    inputs: {
      dashboard: dashboardActions,
      columns: columnActions,
      openAgentChatRoute: navigationLogic.openAgentChatRoute,
      handleDashboardRouteRequest: openersLogic.handleDashboardRouteRequest,
      dashboardContext,
      routePathPrefix: props.routePathPrefix,
      initialRoute: props.initialRoute,
      initialRouteThreadRequest: props.initialRouteThreadRequest,
      // Opening the initial column clears overlays. Wait for it before
      // handling a Settings link so the overlay stays open.
      requestedRoute:
        props.requestedRoute?.request.route === "settings" &&
        !columnsState.hasResolvedInitialRoute
          ? undefined
          : props.requestedRoute,
    },
  });
  return {
    columnsLogic,
    columnsState,
    navigationLogic,
    navigationState,
    openersLogic,
    openersState,
  };
}
