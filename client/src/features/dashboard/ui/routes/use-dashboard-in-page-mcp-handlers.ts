import type { DashboardDisplayContext } from "../../utils/action-bar-layout";
import { useLogic } from "@/features/core/logic/use-logic";
import { useUICapabilities } from "@/features/core/live/ui/ui-capabilities";
import type { DashboardInnerProps } from "../../types";
import { DashboardInPageMcpLogic } from "../dashboard-in-page-mcp-logic";
import type { DashboardRouteOpenersLogic } from "../dashboard-route-openers-logic";
import type { DashboardSearchNavigationLogic } from "../dashboard-search-navigation-logic";

export type DashboardInPageMcpHandlersParams = {
  props: DashboardInnerProps;
  navigationLogic: DashboardSearchNavigationLogic;
  openersLogic: DashboardRouteOpenersLogic;
  dashboardContext: DashboardDisplayContext;
};

export function useDashboardInPageMcpHandlers(
  params: DashboardInPageMcpHandlersParams,
) {
  const { dashboard } = useUICapabilities();
  const { tags, views } = params.props.globalLogic.plugins;
  useLogic({
    LogicClass: DashboardInPageMcpLogic,
    deps: {
      services: {
        logger: params.props.services.logger,
        dashboard: dashboard.services,
      },
      tags: tags.reader,
      views: views.reader,
    },
    inputs: {
      errorHandling: params.props.bgModules.errorHandling,
      dashboardContext: params.dashboardContext,
      openSearchRoute: params.navigationLogic.openSearchRoute,
      setSearchDefinitionSeed: params.navigationLogic.setSearchDefinitionSeed,
      openSettingsRoute: params.openersLogic.openSettingsRoute,
    },
  });
}
