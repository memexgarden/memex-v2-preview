import type { ComponentType, FC, ReactNode } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import { useLogic } from "@/features/core/logic/use-logic";
import type { Props as DashboardProps } from "@/features/dashboard/types";
import { SharedDashboardResourceRouteLogic } from "./shared-dashboard-resource-route-logic";

export const SharedDashboardResourceRoute: FC<{
  Dashboard: ComponentType<DashboardProps>;
  SharedResourcePage: ComponentType<{
    Dashboard: ComponentType<DashboardProps>;
    sharedResourceId: string;
  }>;
  loadingFallback: ReactNode;
  sharedResourceId: string;
}> = ({ Dashboard, SharedResourcePage, loadingFallback, sharedResourceId }) => {
  const location = useLocation();
  const { bgModules } = useUIContext();
  const sharedDashboardResourceRouteInputs: ConstructorParameters<
    typeof SharedDashboardResourceRouteLogic
  >[0]["initialInputs"] = {
    sharedResourceId,
    locationSearch: location.search,
    search: bgModules.search,
  };
  const { state: sharedDashboardResourceRouteState } = useLogic({
    LogicClass: SharedDashboardResourceRouteLogic,
    deps: {},
    inputs: sharedDashboardResourceRouteInputs,
  });
  const { redirectPath, shouldRenderSharedPage } =
    sharedDashboardResourceRouteState;
  if (redirectPath) {
    return <Navigate to={redirectPath} replace={true} />;
  }
  if (shouldRenderSharedPage) {
    return (
      <SharedResourcePage
        Dashboard={Dashboard}
        sharedResourceId={sharedResourceId}
      />
    );
  }
  return loadingFallback;
};
