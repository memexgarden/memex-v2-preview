import { Suspense, type FC } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import {
  buildSharedAskPath,
  buildSharedExternalUrlPath,
  getViewerToolModeForSharedLinkMode,
  type SharedLinkUrlTarget,
} from "@app/common/features/core/utils/content/shared-link-url";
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
import { useLogic } from "@/features/core/logic/use-logic";
import { ReadRouteLogic } from "./website-entry-logic";
import { AppSurfaceRoute } from "./app-surface-route";
import {
  ContentViewerLoadingShell,
  ContentViewerPage,
} from "./content-viewer-lazy-pages";

const loadImportUrlToLibrary = () =>
  import("@/features/content-viewer/utils/import-url-to-library");
const ReadRouteContent: FC<{
  context: OptionsContextType;
  target: Extract<
    SharedLinkUrlTarget,
    {
      kind: "content" | "externalUrl";
    }
  >;
  onLastBack?: () => void;
}> = ({ context, target, onLastBack }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const targetKind = target.kind;
  const readRouteInputs: ConstructorParameters<
    typeof ReadRouteLogic
  >[0]["initialInputs"] = {
    targetKind,
    targetContentId: target.kind === "content" ? target.contentId : undefined,
    targetUrl: target.kind === "externalUrl" ? target.url : undefined,
    targetMode: target.mode,
    targetInviteToken: target.inviteToken,
    targetSharedResourceId:
      target.kind === "content" ? target.sharedResourceId : undefined,
    pageInteractions: context.bgModules.pageInteractions,
    search: context.bgModules.search,
    locationSearch: location.search,
    navigate,
  };
  const { logic: readRouteLogic, state: readRouteState } = useLogic({
    LogicClass: ReadRouteLogic,
    deps: { loadImportUrlToLibrary },
    inputs: readRouteInputs,
  });
  const { resolution } = readRouteState;
  if (!resolution) {
    return (
      <Suspense fallback={null}>
        <ContentViewerLoadingShell />
      </Suspense>
    );
  }
  if (resolution.kind === "ask") {
    return (
      <Navigate
        to={buildSharedAskPath({
          threadContentEntityId: resolution.threadContentEntityId,
        })}
        replace={true}
      />
    );
  }
  return (
    <ContentViewerPage
      context={context}
      onLastBack={onLastBack}
      routeContentId={resolution.contentId}
      routeUrl={resolution.url}
      routeSelectorId={resolution.selectorId}
      routeMode={resolution.mode}
      publicNoteId={resolution.publicNoteId}
      sharedPublicToken={resolution.inviteToken}
      sharedResourceId={resolution.sharedResourceId}
      isRouteUrlImportManaged={targetKind === "externalUrl"}
      sharedToolMode={
        getViewerToolModeForSharedLinkMode(resolution.mode) ?? undefined
      }
      onSavedContentEntityId={readRouteLogic.handleSavedContentEntityId}
    />
  );
};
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
      loadingFallback={
        <Suspense fallback={null}>
          <ContentViewerLoadingShell />
        </Suspense>
      }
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
          <ReadRouteContent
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
          <ReadRouteContent context={context} target={target} />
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
        <ReadRouteContent context={context} target={target} />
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
