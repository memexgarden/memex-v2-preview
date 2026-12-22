import type { DashboardDisplayContext } from "../../utils/action-bar-layout";
import type { DashboardInnerProps } from "../../types";
import type { DashboardColumnsInputs } from "../dashboard-columns-plugin";

type LayoutInputs = Pick<
  DashboardColumnsInputs,
  | "isMobilePhone"
  | "viewportWidth"
  | "shouldUseSingleRouteLayout"
  | "initialPrimaryColumn"
  | "initialSecondaryColumn"
  | "initialFocusedColumn"
>;

/** The inputs of the dashboard columns for the props and the layout. */
export function getDashboardColumnsInputs({
  props,
  dashboardContext,
  layout,
}: {
  props: DashboardInnerProps;
  dashboardContext: DashboardDisplayContext;
  layout: LayoutInputs;
}): DashboardColumnsInputs {
  return {
    ...layout,
    dashboardContext,
    isMobileAppWebView: props.deviceInfo.isMobileAppWebView,
    routePathPrefix: props.routePathPrefix,
    isSidebarRouteVisible: props.isSidebarRouteVisible,
    onSidebarRouteActivated: props.onSidebarRouteActivated,
    initialRoute:
      props.initialRoute === "settings" ? undefined : props.initialRoute,
    // With nothing else to pick the first route, the dashboard's single
    // search column mounts on the first render instead of in the fallback
    // route timer after mount. The sidebar keeps the timer.
    opensSearchColumnOnMount:
      dashboardContext !== "sidebar" &&
      !props.shouldStartActionBarOnly &&
      props.initialRoute == null &&
      props.requestedRoute == null &&
      props.initialEventBatch == null &&
      layout.initialSecondaryColumn == null &&
      layout.initialFocusedColumn === "search",
  };
}
