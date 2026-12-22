import { MessagePanel } from "@/features/core/ui/registry/message-panel/message-panel";
import { loadDashboardModule } from "./frontend-app";
import { lazy, type FC } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useUIContext } from "@/features/core/live/ui/context-provider";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import type { SharedLinkUrlTarget } from "@app/common/features/core/utils/content/shared-link-url";
import { getSharedLinkTargetFromLocation } from "./app-routes-helpers";
import { FullPageLoadingFallback } from "@/features/auth/ui/full-page-loading";
import { useLogic } from "@/features/core/logic/use-logic";
import {
  SearchRouteLogic,
  SharedDashboardResourceRouteLogic,
  ViewRouteLogic,
} from "./website-entry-logic";
import { AppSurfaceRoute } from "./app-surface-route";
import { lazyAnnotationEditor } from "@/features/core/live/ui/lazy-ui-modules";

type DashboardModule = typeof import("@/features/dashboard/ui");
export type DashboardComponent = DashboardModule["Dashboard"];
// The page shows a shared chat or shared notes, so their code loads with it.
const SharedResourcePage = lazy(() =>
  Promise.all([
    import("./shared-resource-page"),
    import("@/features/core/live/ui/app-ui-capabilities").then((module) =>
      module.preloadAgentChatView(),
    ),
    lazyAnnotationEditor.load(),
  ]).then(([page]) => page),
);
const ViewRouteContent: FC<{
  context: OptionsContextType;
  Dashboard: DashboardComponent;
  target: Extract<
    SharedLinkUrlTarget,
    {
      kind: "view";
    }
  >;
}> = ({ context, Dashboard, target }) => {
  const { state: viewRouteState } = useLogic({
    LogicClass: ViewRouteLogic,
    deps: {
      inviteToken: target.inviteToken,
      search: context.bgModules.search,
      errorHandling: context.bgModules.errorHandling,
    },
  });
  const { resolveInviteState } = viewRouteState;
  if (resolveInviteState === "pristine" || resolveInviteState === "running") {
    return <FullPageLoadingFallback />;
  }
  if (resolveInviteState === "error") {
    return (
      <MessagePanel
        title="Could not open this shared view"
        subtitle={viewRouteState.resolveInviteError}
      />
    );
  }
  return (
    <Dashboard
      {...context}
      initialRoute={"search"}
      initialSelectedDashboardViewId={target.viewId}
    />
  );
};
const SearchRouteContent: FC<{
  context: OptionsContextType;
  Dashboard: DashboardComponent;
  inviteToken?: string;
}> = ({ context, Dashboard, inviteToken }) => {
  const { state: searchRouteState } = useLogic({
    LogicClass: SearchRouteLogic,
    deps: {
      inviteToken,
      search: context.bgModules.search,
      errorHandling: context.bgModules.errorHandling,
    },
  });
  const { sharedResourceId, resolveState } = searchRouteState;
  const isResolving = resolveState === "pristine" || resolveState === "running";
  if (isResolving) {
    return <FullPageLoadingFallback />;
  }
  if (resolveState === "error") {
    return (
      <MessagePanel
        title="Could not open this shared search"
        subtitle={searchRouteState.resolveError}
      />
    );
  }
  if (sharedResourceId) {
    return (
      <SharedResourcePage
        Dashboard={Dashboard}
        sharedResourceId={sharedResourceId}
      />
    );
  }
  return <Dashboard {...context} initialRoute={"search"} />;
};
export const SearchRoute: FC = () => {
  const location = useLocation();
  const target = (() => getSharedLinkTargetFromLocation(location))();
  if (target?.kind !== "search" || target.inviteToken == null) {
    return (
      <Navigate
        to={`/dashboard/search${location.search}${location.hash}`}
        replace={true}
      />
    );
  }
  return (
    <AppSurfaceRoute
      title={"Memex"}
      routeModule={loadDashboardModule}
      render={({ context }, { Dashboard }) => (
        <SearchRouteContent
          context={context}
          Dashboard={Dashboard}
          inviteToken={
            target?.kind === "search" ? target.inviteToken : undefined
          }
        />
      )}
    />
  );
};
export const ViewRoute: FC = () => {
  const location = useLocation();
  const target = (() => getSharedLinkTargetFromLocation(location))();
  if (target?.kind !== "view") {
    return <Navigate to={"/dashboard"} replace={true} />;
  }
  return (
    <AppSurfaceRoute
      title={"Memex"}
      routeModule={loadDashboardModule}
      render={({ context }, { Dashboard }) => (
        <ViewRouteContent
          context={context}
          Dashboard={Dashboard}
          target={target}
        />
      )}
    />
  );
};
export const SharedDashboardResourceRoute: FC<{
  Dashboard: DashboardComponent;
  sharedResourceId: string;
}> = ({ Dashboard, sharedResourceId }) => {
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
  return <FullPageLoadingFallback />;
};
