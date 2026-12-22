import {
  type DashboardBootstrap,
  type DashboardBootstrapParams,
  loadDashboardBootstrap,
  readDashboardBootstrapSync,
} from "../utils/dashboard-bootstrap";
import { getDashboardPageLocalStorage } from "../storage/page-local-storage";
import { useLogic } from "@/features/core/logic/use-logic";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import {
  getDefaultDashboardActiveSidebarState,
  getDefaultDashboardSurfaceLayoutState,
} from "../utils/dashboard-persisted-layout";
import {
  DashboardBootstrapLogic,
  type DashboardBootstrapLogicProps,
} from "./dashboard-bootstrap-logic";
import { getDefaultDashboardStateCache } from "../state-cache";
import { normalizeDashboardEvent } from "../event-router";
import { useUIContext } from "@/ui-scripts/context-provider";
import {
  buildLandingDemoSignupPath,
  isAnonymousLandingDemoSearch,
  setLandingDemoConversionUserId,
} from "@/features/demo-mode/config";
import { getDashboardViewState } from "../utils/get-dashboard-view-state";
import { useUICapabilities } from "@/ui-scripts/ui-capabilities";
import type { Props } from "../types";
import {
  getDashboardViewportSize,
  getInitialDashboardSearchContainerWidth,
  getInitialDashboardSideColumnWidth,
  getExplicitInitialSurfaceLayoutState,
} from "../utils/dashboard-initial-layout";
import {
  getInitialRouteFromDashboardEventCommands,
  getDashboardRouteFromCurrentUrl,
  getDashboardViewIdFromCurrentUrl,
  getDashboardThreadRouteRequestFromCurrentUrl,
  isDashboardRoutePathname,
} from "../utils/dashboard-route-url";
import { DashboardInner } from "./dashboard-inner";
import {
  DashboardAIChatRouteSurface,
  DashboardNotesRouteSurface,
} from "./routes/dashboard-route-surface-rendering";

export const preloadDashboardAIChatRouteSurface = (): Promise<void> =>
  DashboardAIChatRouteSurface.preload();
export const preloadDashboardNotesRouteSurface = (): Promise<void> =>
  DashboardNotesRouteSurface.preload();
export const Dashboard = (props: Props) => {
  const uiContext = useUIContext();
  const globalState = useLogicState(uiContext.globalLogic);
  const deviceInfo = globalState.deviceInfo;
  const userId = globalState.user?.id;
  const { dashboardSearchViewModeStorageKey } = useUICapabilities().search;
  const isSidebarDashboard = props.context === "sidebar";
  const isLandingDemoRoute =
    typeof window !== "undefined" &&
    isAnonymousLandingDemoSearch(window.location.search);
  const shouldUsePersistedDashboardState =
    !isSidebarDashboard &&
    typeof props.services.localStorage?.getItem === "function";
  const initialEventCommands =
    props.initialEventBatch?.events.flatMap((event) =>
      normalizeDashboardEvent(event),
    ) ?? [];
  const initialEventRoute =
    getInitialRouteFromDashboardEventCommands(initialEventCommands);
  const browserInitialRoute = getDashboardRouteFromCurrentUrl(
    props.context,
    props.routePathPrefix,
  );
  const effectiveInitialRoute =
    browserInitialRoute ?? initialEventRoute ?? props.initialRoute;
  const shouldStartActionBarOnly =
    props.context === "sidebar" &&
    props.initialRouteBehavior === "actionBarOnly" &&
    browserInitialRoute == null &&
    initialEventRoute == null &&
    props.initialRoute == null;
  const effectiveInitialSelectedDashboardViewId =
    getDashboardViewIdFromCurrentUrl(
      browserInitialRoute,
      props.routePathPrefix,
    ) ?? props.initialSelectedDashboardViewId;
  const isDirectViewRoute =
    effectiveInitialSelectedDashboardViewId != null &&
    typeof window !== "undefined" &&
    !isDashboardRoutePathname({
      pathname: window.location.pathname,
      routePathPrefix: props.routePathPrefix,
    });
  const browserInitialThreadRouteRequest =
    getDashboardThreadRouteRequestFromCurrentUrl(
      browserInitialRoute,
      props.routePathPrefix,
    );
  const explicitInitialSurfaceLayoutState =
    getExplicitInitialSurfaceLayoutState(effectiveInitialRoute);
  const shouldOverridePersistedRouteState =
    explicitInitialSurfaceLayoutState != null;
  const defaultDashboardStateCache = getDefaultDashboardStateCache();
  const initialViewportSize = getDashboardViewportSize({
    deviceInfo,
    previewViewportHeight: props.previewViewportHeight,
    previewViewportWidth: props.previewViewportWidth,
  });
  const { viewType: initialDashboardViewType } = getDashboardViewState({
    deviceInfo,
    forceMobile: props.forceMobile === true,
    viewportHeight: initialViewportSize.height,
    viewportWidth: initialViewportSize.width,
  });
  const initialBootstrap: DashboardBootstrap = {
    initialRoute: shouldUsePersistedDashboardState
      ? null
      : effectiveInitialRoute,
    initialActiveSidebarState: shouldUsePersistedDashboardState
      ? null
      : getDefaultDashboardActiveSidebarState(),
    initialSurfaceLayoutState:
      shouldUsePersistedDashboardState && !shouldOverridePersistedRouteState
        ? null
        : (explicitInitialSurfaceLayoutState ??
          getDefaultDashboardSurfaceLayoutState()),
    initialCollapsedFilterSections: shouldUsePersistedDashboardState
      ? undefined
      : null,
    initialDashboardSearchState: shouldUsePersistedDashboardState
      ? null
      : defaultDashboardStateCache.search,
    initialDashboardFilterSidebarState: shouldUsePersistedDashboardState
      ? null
      : defaultDashboardStateCache.filterSidebar,
  };
  const bootstrapParams: DashboardBootstrapParams = {
    initialBootstrap,
    shouldUsePersistedDashboardState,
    dashboardSearchViewModeStorageKey,
    effectiveInitialRoute,
    explicitInitialSurfaceLayoutState,
    defaultDashboardStateCache,
    context: props.context,
  };
  const loadBootstrap = () =>
    loadDashboardBootstrap({
      ...bootstrapParams,
      localStorage: props.services.localStorage,
    });
  const ownedLogicInputs5: DashboardBootstrapLogicProps<
    typeof initialBootstrap
  > = {
    getInitialBootstrap: () => initialBootstrap,
    readBootstrapSync: () =>
      readDashboardBootstrapSync({
        ...bootstrapParams,
        storage: getDashboardPageLocalStorage(),
      }),
    loadBootstrap,
    isLandingDemoRoute,
    isSidebarDashboard,
    getCurrentAuthUser: () => props.bgModules.auth.getCurrentAuthUser(),
    startLandingDemoSignup: (userId) => {
      setLandingDemoConversionUserId(userId);
      window.location.assign(buildLandingDemoSignupPath(userId));
    },
  };
  const { logic: bootstrapLogic, state: bootstrapState } = useLogic({
    LogicClass: DashboardBootstrapLogic<typeof initialBootstrap>,
    deps: { services: { logger: uiContext.services.logger } },
    inputs: ownedLogicInputs5,
  });
  const {
    bootstrap,
    isLandingDemoBannerVisible,
    landingDemoSignupState,
    shouldRenderDeferredSidebarDashboardInner,
  } = bootstrapState;
  if (
    !shouldRenderDeferredSidebarDashboardInner ||
    bootstrap.initialActiveSidebarState == null ||
    bootstrap.initialSurfaceLayoutState == null ||
    bootstrap.initialCollapsedFilterSections === undefined ||
    bootstrap.initialDashboardSearchState == null ||
    bootstrap.initialDashboardFilterSidebarState == null ||
    bootstrap.initialRoute === null
  ) {
    return (
      <div
        className={
          "relative isolate w-screen h-screen overflow-hidden text-foreground"
        }
      >
        <div />
      </div>
    );
  }
  const initialSearchContainerWidth = getInitialDashboardSearchContainerWidth({
    activeSidebarState: bootstrap.initialActiveSidebarState,
    dashboardViewType: initialDashboardViewType,
    viewportWidth: initialViewportSize.width,
  });
  return (
    <DashboardInner
      {...props}
      isLandingDemoRoute={isLandingDemoRoute}
      isLandingDemoBannerVisible={isLandingDemoBannerVisible}
      isLandingDemoSignupPending={
        landingDemoSignupState === "running" ||
        landingDemoSignupState === "success"
      }
      onLandingDemoSignup={bootstrapLogic.handleLandingDemoSignup}
      initialRoute={bootstrap.initialRoute}
      initialRouteThreadRequest={browserInitialThreadRouteRequest}
      initialSelectedDashboardViewId={effectiveInitialSelectedDashboardViewId}
      isDirectViewRoute={isDirectViewRoute}
      deviceInfo={deviceInfo}
      userId={userId}
      shouldStartActionBarOnly={shouldStartActionBarOnly}
      initialActiveSidebarState={bootstrap.initialActiveSidebarState}
      initialSurfaceLayoutState={bootstrap.initialSurfaceLayoutState}
      initialSearchContainerWidth={initialSearchContainerWidth}
      initialCollapsedFilterSections={bootstrap.initialCollapsedFilterSections}
      initialDashboardSearchState={bootstrap.initialDashboardSearchState}
      initialDashboardFilterSidebarState={
        bootstrap.initialDashboardFilterSidebarState
      }
      initialDashboardSideColumnWidth={getInitialDashboardSideColumnWidth({
        availableWidth: initialSearchContainerWidth,
        surfaceLayoutState: bootstrap.initialSurfaceLayoutState,
      })}
    />
  );
};
