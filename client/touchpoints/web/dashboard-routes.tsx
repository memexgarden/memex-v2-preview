import {
  DASHBOARD_SETUP_OPTIONS,
  type DashboardBoot,
  loadDashboardModule,
} from "./frontend-app";
import { Suspense, lazy, type FC } from "react";
import { cn } from "@/features/core/ui/coss/lib/utils";
import { Navigate, useLocation } from "react-router-dom";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import {
  getDashboardQuery,
  getInitialDashboardRouteFromPathname,
  buildSharedTokenInviteRedirectPath,
} from "./app-routes-helpers";
import { isForcedMobileDashboard } from "@/features/dashboard/utils/is-forced-mobile-dashboard";
import { getDashboardHistoryRouteState } from "@/features/dashboard/utils/history-state";
import { FullPageLoadingFallback } from "@/features/auth/ui/full-page-loading";
import { OPTIMISTIC_SHARED_NAV_EVENT_NAME } from "@/features/sharing/ui/optimistic-shared-navigation";
import { isObsidianHostedDashboard } from "@/features/obsidian/utils/hosted-dashboard";
import { useLogic } from "@/features/core/logic/use-logic";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { getDashboardRouteBoot } from "./web-app-boot-state";
import { DashboardPageLogic } from "@/features/dashboard/ui/dashboard-page-logic";
import { SharedDashboardResourceRoute } from "@/features/sharing/ui/shared-dashboard-resource-route";
import { AppSurfaceRoute } from "./app-surface-route";
import { ContentViewerPage } from "./content-viewer-lazy-pages";
import {
  SharedResourcePage,
  type DashboardComponent,
} from "./shared-link-dashboard-routes";

const ObsidianBrowserAuthLaunchPage = lazy(() =>
  import("@/features/obsidian/ui/obsidian-browser-auth-launch-page").then(
    (m) => ({
      default: m.ObsidianBrowserAuthLaunchPage,
    }),
  ),
);
const SharedResourceInvitePage = lazy(() =>
  import("@/features/sharing/ui/shared-resource-invite-page").then((m) => ({
    default: m.SharedResourceInvitePage,
  })),
);
const ObsidianHostedDashboardSurface = lazy(() =>
  import("@/features/app-runtime/ui/obsidian-hosted-dashboard-surface").then(
    (m) => ({
      default: m.ObsidianHostedDashboardSurface,
    }),
  ),
);
/**
 * A signed-out visit goes to the auth page before the platform starts. A
 * visit with a stored session renders the dashboard during the global load.
 * No full-page loader shows before the dashboard.
 */
export const DashboardRoute: FC<{ dashboardBoot?: DashboardBoot }> = ({
  dashboardBoot,
}) => {
  const location = useLocation();
  const routeBoot = getDashboardRouteBoot(location);
  if (routeBoot.authPath != null) {
    return (
      <Navigate
        to={routeBoot.authPath}
        replace={true}
        state={{ from: location }}
      />
    );
  }
  const boot =
    dashboardBoot &&
    routeBoot.renderBeforeLoad &&
    dashboardBoot.href === window.location.href
      ? dashboardBoot
      : undefined;
  return (
    <AppSurfaceRoute
      title={"Memex"}
      loadingFallback={null}
      renderBeforeLoad={routeBoot.renderBeforeLoad}
      initialBoot={boot}
      setupOptions={DASHBOARD_SETUP_OPTIONS}
      routeModule={loadDashboardModule}
      render={({ context }, { Dashboard }) => (
        <DashboardPage context={context} Dashboard={Dashboard} />
      )}
    />
  );
};
const CardPreview = lazy(
  () => import("./website/features/landing-page/ui/library-examples"),
);
const DashboardPage: FC<{
  context: OptionsContextType;
  Dashboard: DashboardComponent;
}> = ({ context, Dashboard }) => {
  const location = useLocation();
  const isMobilePreview = isForcedMobileDashboard(
    location.search,
    location.pathname,
  );
  const {
    sharedToken,
    sharedInviteId,
    sharedResourceId,
    selectedDashboardViewId,
    shouldShowMobileViewerOverlay,
    opensAdminSettings,
    cardPreview,
  } = getDashboardQuery(location.search);
  const normalizedDashboardPathname = location.pathname.replace(/\/+$/, "");
  const dashboardHistoryRouteState =
    typeof window === "undefined"
      ? getDashboardHistoryRouteState(location.state)
      : getDashboardHistoryRouteState(window.history.state);
  const rootDashboardLocationKey =
    normalizedDashboardPathname === "/dashboard" &&
    dashboardHistoryRouteState?.kind === "single" &&
    dashboardHistoryRouteState.route === "search"
      ? `${location.key}:${location.pathname}${location.search}${location.hash}`
      : undefined;
  const websiteInputs4: ConstructorParameters<
    typeof DashboardPageLogic
  >[0]["initialInputs"] = {
    eventName: OPTIMISTIC_SHARED_NAV_EVENT_NAME,
    sharedToken,
    sharedInviteId,
    sharedResourceId,
    rootDashboardLocationKey,
  };
  const { state: dashboardPageState } = useLogic({
    LogicClass: DashboardPageLogic,
    deps: {},
    inputs: websiteInputs4,
  });
  const { optimisticSharedToken } = dashboardPageState;
  const isObsidianHostedSurface = isObsidianHostedDashboard(location.search);
  const globalState = useLogicState(context.globalLogic);
  const hasAuthSession = globalState.hasAuthSession;
  const initialDashboardRoute = getInitialDashboardRouteFromPathname(
    location.pathname,
  );
  const routeRequest = dashboardPageState.rootDashboardRouteRequest;
  const rootDashboardRouteRequest =
    routeRequest && routeRequest.locationKey === rootDashboardLocationKey
      ? routeRequest.requestedRoute
      : undefined;
  const sharedInviteToken = sharedToken ?? optimisticSharedToken;
  if (sharedInviteToken) {
    return (
      <Navigate
        to={buildSharedTokenInviteRedirectPath(
          location.search,
          sharedInviteToken,
        )}
        replace={true}
      />
    );
  }
  if (sharedInviteId) {
    return <SharedResourceInvitePage inviteId={sharedInviteId} />;
  }
  if (sharedResourceId) {
    return (
      <SharedDashboardResourceRoute
        Dashboard={Dashboard}
        SharedResourcePage={SharedResourcePage}
        loadingFallback={<FullPageLoadingFallback />}
        sharedResourceId={sharedResourceId}
      />
    );
  }
  if (cardPreview)
    return (
      <Suspense fallback={null}>
        <CardPreview layout={cardPreview} />
      </Suspense>
    );
  const dashboard = (
    <>
      <Dashboard
        {...context}
        forceMobile={isMobilePreview}
        initialRoute={initialDashboardRoute}
        initialSelectedDashboardViewId={selectedDashboardViewId}
        requestedRoute={
          opensAdminSettings
            ? {
                id: -1,
                request: {
                  route: "settings",
                  settingsSearchQuery: "Admin",
                },
              }
            : rootDashboardRouteRequest
        }
      />
      {shouldShowMobileViewerOverlay ? (
        <div className={cn("", "fixed inset-0 z-1000 overflow-hidden")}>
          <Suspense fallback={<FullPageLoadingFallback />}>
            <ContentViewerPage context={context} />
          </Suspense>
        </div>
      ) : null}
    </>
  );
  if (isObsidianHostedSurface) {
    return (
      <ObsidianHostedDashboardSurface>
        {hasAuthSession === true ? (
          dashboard
        ) : (
          <ObsidianBrowserAuthLaunchPage />
        )}
      </ObsidianHostedDashboardSurface>
    );
  }
  return dashboard;
};
