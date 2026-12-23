import { Suspense, type ComponentProps, type FC } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { buildSharedExternalUrlPath } from "@app/common/features/core/utils/content/shared-link-url";
import {
  getParentWindowOrigin,
  getSharedLinkTargetFromLocation,
} from "./app-routes-helpers";
import { loadDashboardModule } from "./frontend-app";
import {
  LANDING_DEMO_CLOSE_OVERLAY_LAST_BACK_ACTION,
  LANDING_DEMO_CLOSE_OVERLAY_MESSAGE_TYPE,
} from "./website/features/landing-page/demo-overlay-constants";
import {
  LandingDemoToast,
  LandingDemoToastProvider,
  getLandingDemoToastFromSearch,
} from "./website/features/landing-demo-toast/ui";
import { getDemoModeFromSearch } from "@/features/demo-mode/utils/config";
import { ReadRouteContent } from "@/features/content-viewer/ui/read-route-content";
import {
  LANDING_DEMO_TOAST_SUBTITLE_QUERY_PARAM,
  LANDING_DEMO_TOAST_TITLE_QUERY_PARAM,
} from "./website/features/landing-demo-toast/types";
import { AppSurfaceRoute } from "./app-surface-route";
import {
  ContentViewerLoadingShell,
  ContentViewerPage,
} from "./content-viewer-lazy-pages";

const contentViewerLoadingFallback = (
  <Suspense fallback={null}>
    <ContentViewerLoadingShell />
  </Suspense>
);
const LANDING_DEMO_TOAST_QUERY_PARAMS = [
  LANDING_DEMO_TOAST_TITLE_QUERY_PARAM,
  LANDING_DEMO_TOAST_SUBTITLE_QUERY_PARAM,
];
const ReaderRouteContent: FC<
  Pick<
    ComponentProps<typeof ReadRouteContent>,
    "context" | "target" | "onLastBack"
  >
> = (props) => (
  <ReadRouteContent
    {...props}
    ContentViewerPage={ContentViewerPage}
    loadingFallback={contentViewerLoadingFallback}
    hostQueryParams={LANDING_DEMO_TOAST_QUERY_PARAMS}
  />
);
export const ReadRoute: FC = () => {
  const location = useLocation();
  const target = (() => getSharedLinkTargetFromLocation(location))();
  if (target?.kind !== "content" && target?.kind !== "externalUrl") {
    return <Navigate to={"/dashboard"} replace={true} />;
  }
  const demoMode = getDemoModeFromSearch(location.search, "pdf");
  const demoToast = getLandingDemoToastFromSearch(location.search);
  const isSharedReader = (target.inviteToken?.trim().length ?? 0) > 0;
  const lastBackAction = new URLSearchParams(location.search).get(
    "lastBackAction",
  );
  const onLastBack =
    lastBackAction === LANDING_DEMO_CLOSE_OVERLAY_LAST_BACK_ACTION
      ? () => {
          window.parent.postMessage(
            { type: LANDING_DEMO_CLOSE_OVERLAY_MESSAGE_TYPE },
            getParentWindowOrigin(),
          );
        }
      : undefined;
  return (
    <AppSurfaceRoute
      title={"Memex Reader"}
      loadingFallback={contentViewerLoadingFallback}
      setupOptions={
        isSharedReader
          ? {
              demoMode,
              deferAuthBootstrap: true,
              skipAuthBootGate: true,
            }
          : { demoMode }
      }
      render={({ context }) => (
        <LandingDemoToastProvider value={demoToast}>
          <ReaderRouteContent
            context={context}
            target={target}
            onLastBack={onLastBack}
          />
          <LandingDemoToast />
        </LandingDemoToastProvider>
      )}
    />
  );
};
export const AskRoute: FC = () => {
  const location = useLocation();
  const target = (() => getSharedLinkTargetFromLocation(location))();
  const request =
    target?.kind === "thread"
      ? {
          id: 1,
          request: {
            route: "agent-chat" as const,
            threadId: target.threadContentEntityId,
          },
        }
      : undefined;
  if (target?.kind === "externalUrl") {
    return (
      <AppSurfaceRoute
        title={"Memex Reader"}
        render={({ context }) => (
          <ReaderRouteContent context={context} target={target} />
        )}
      />
    );
  }
  if (target == null) {
    return (
      <Navigate
        to={`/dashboard/ask${location.search}${location.hash}`}
        replace={true}
      />
    );
  }
  return (
    <AppSurfaceRoute
      title={"Memex"}
      routeModule={loadDashboardModule}
      render={({ context }, { Dashboard }) => (
        <Dashboard
          {...context}
          initialRoute={"agent-chat"}
          requestedRoute={request}
        />
      )}
    />
  );
};
export const ExternalUrlRoute: FC = () => {
  const location = useLocation();
  const target = (() => getSharedLinkTargetFromLocation(location))();
  if (target?.kind !== "externalUrl") {
    return <Navigate to={"/dashboard"} replace={true} />;
  }
  return (
    <AppSurfaceRoute
      title={"Memex Reader"}
      render={({ context }) => (
        <ReaderRouteContent context={context} target={target} />
      )}
    />
  );
};
export const RootExternalUrlRoute: FC = () => {
  const location = useLocation();
  const target = (() => getSharedLinkTargetFromLocation(location))();
  if (target?.kind !== "externalUrl") {
    return <Navigate to={"/dashboard"} replace={true} />;
  }
  return (
    <Navigate
      to={buildSharedExternalUrlPath({
        url: target.url,
        mode: "notes",
      })}
      replace={true}
    />
  );
};
