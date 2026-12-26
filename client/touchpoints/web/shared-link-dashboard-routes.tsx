import { loadDashboardModule } from "./frontend-app";
import { lazy, type FC } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { getSharedLinkTargetFromLocation } from "./app-routes-helpers";
import { FullPageLoadingFallback } from "@/features/auth/ui/full-page-loading";
import { SearchRouteContent } from "@/features/sharing/ui/search-route-content";
import { ViewRouteContent } from "@/features/sharing/ui/view-route-content";
import { AppSurfaceRoute } from "./app-surface-route";
import { lazyAnnotationEditor } from "@/features/core/live/ui/lazy-ui-modules";

type DashboardModule = typeof import("@/features/dashboard/ui");
export type DashboardComponent = DashboardModule["Dashboard"];
// The page shows a shared chat or shared notes, so their code loads with it.
export const SharedResourcePage = lazy(() =>
  Promise.all([
    import("./shared-resource-page"),
    import("@/features/core/live/ui/app-ui-capabilities").then((module) =>
      module.preloadAgentChatView(),
    ),
    lazyAnnotationEditor.load(),
  ]).then(([page]) => page),
);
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
          SharedResourcePage={SharedResourcePage}
          loadingFallback={<FullPageLoadingFallback />}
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
          loadingFallback={<FullPageLoadingFallback />}
          target={target}
        />
      )}
    />
  );
};
