import {
  AUTH_PATH,
  CHECKOUT_PATH,
  DASHBOARD_PATH,
} from "@/features/app-entry-points/utils/paths";
import { MEMEX_ADMIN_SETTINGS_PATH } from "@app/common/features/core/utils/public-endpoints";
import { getPublicWebApp } from "./public-frontend-app";
import { FrontendAppProvider } from "@/features/core/ui/frontend-app-context";
import type { App } from "@/features/core/types";
import type { DashboardBoot } from "./frontend-app";
import { Suspense, lazy, type FC, type ReactNode } from "react";
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
} from "react-router-dom";
import { ThemeProvider } from "@/features/ui-theme/ui/provider";
import { FontLoader } from "@/features/ui-theme/ui/font-loader";
import { ICON_EXT_PATH_REGISTRY } from "@/features/icons/utils/constants";
import { ScrollToTop } from "@/features/core/ui/scroll-to-top";
import { ResponsiveToastProvider } from "@/features/core/ui/components/responsive-toast-provider";
import {
  getInitialWebsiteTheme,
  getRouteToastLayout,
} from "./app-routes-helpers";
import { FullPageLoadingFallback } from "@/features/auth/ui/full-page-loading";
import { buildAuthRedirectPath } from "@/features/auth/types";
import { getLandingDemoContentConfigForOrigin } from "@/features/landing-page/utils/demo-content";
import {
  LANDING_DEMO_TOAST_SUBTITLE_QUERY_PARAM,
  LANDING_DEMO_TOAST_TITLE_QUERY_PARAM,
} from "@/features/landing-page/ui/demo-toast";
import { initializeBrowserDeviceInfoTracking } from "@/features/core/utils/device-info";
import {
  OBSIDIAN_SIDEBAR_HOST_QUERY_PARAM,
  OBSIDIAN_SIDEBAR_HOST_QUERY_VALUE,
} from "@/features/obsidian/utils/hosted-dashboard";
import {
  ANONYMOUS_LANDING_DEMO_QUERY_PARAM,
  ANONYMOUS_LANDING_DEMO_QUERY_VALUE,
} from "@app/common/features/demo-mode/types";
import { AppPageTitle, AppSurfaceRoute } from "./app-surface-route";
import { DashboardRoute } from "./dashboard-routes";
import {
  AskRoute,
  ExternalUrlRoute,
  ReadRoute,
  RootExternalUrlRoute,
} from "./read-routes";
import { NoteRoute } from "./note-routes";
import { SearchRoute, ViewRoute } from "./shared-link-dashboard-routes";

const AuthPageWrapper = lazy(() =>
  import("./auth-page-wrapper").then((m) => ({ default: m.AuthPageWrapper })),
);
const CheckoutRoute = lazy(() =>
  import("@/features/entitlements/ui/checkout-route").then((m) => ({
    default: m.CheckoutRoute,
  })),
);
const SharedInviteRoute = lazy(() =>
  import("@/features/sharing/ui/shared-invite-route").then((m) => ({
    default: m.SharedInviteRoute,
  })),
);
const MobileContentScriptBridgePage = lazy(() =>
  import("./mobile-content-script-bridge").then((m) => ({
    default: m.MobileContentScriptBridgePage,
  })),
);
const UpgradeSuccessPage = lazy(() =>
  import("@/features/entitlements/ui/upgrade-success").then((m) => ({
    default: m.UpgradeSuccessPage,
  })),
);
const ComponentLibraryPage = lazy(() =>
  import("./component-library-page").then((m) => ({
    default: m.MemexComponentLibraryPage,
  })),
);
const ExtensionPairingPage = lazy(() =>
  import("@/features/self-hosting/ui/extension-pairing-page").then((m) => ({
    default: m.ExtensionPairingPage,
  })),
);
initializeBrowserDeviceInfoTracking();
const GetStartedPage = lazy(() => import("./get-started-route"));
const MigrationPage = lazy(() => import("./migration-page"));
const IntegrationsPage = lazy(
  () => import("@/features/onboarding/ui/integrations-redirect"),
);
const AuthRoutePage: FC = () => {
  const location = useLocation();
  const authPath = location.pathname === "/login" ? "/login" : "/auth";
  return (
    <AppSurfaceRoute
      title={authPath === "/login" ? "Memex - Login" : "Memex - Auth"}
      render={({ context }) => <AuthPageWrapper context={context} />}
    />
  );
};
const LegacyLandingDemoRedirect: FC<{ surface: "web" | "youtube" }> = ({
  surface,
}) => {
  const location = useLocation();
  const config = getLandingDemoContentConfigForOrigin(window.location.origin);
  const contentId =
    surface === "youtube" ? config.youtubeContentId : config.webContentId;
  const previousParams = new URLSearchParams(location.search);
  const params = new URLSearchParams({
    [ANONYMOUS_LANDING_DEMO_QUERY_PARAM]: ANONYMOUS_LANDING_DEMO_QUERY_VALUE,
  });
  for (const key of [
    "sidebarMode",
    "chatThreadId",
    "openSidebar",
    "sidebarLayout",
    "uiTheme",
    LANDING_DEMO_TOAST_TITLE_QUERY_PARAM,
    LANDING_DEMO_TOAST_SUBTITLE_QUERY_PARAM,
  ]) {
    const value = previousParams.get(key);
    if (value != null) {
      params.set(key, value);
    }
  }
  if (surface === "youtube" && params.get("sidebarLayout") === "mobile") {
    params.set("mobilePreview", "1");
  }
  return (
    <Navigate
      to={{
        pathname: `/read/${encodeURIComponent(contentId)}`,
        search: `?${params.toString()}`,
        hash: location.hash,
      }}
      replace
    />
  );
};
const AppRoutes: FC<{ dashboardBoot?: DashboardBoot }> = ({
  dashboardBoot,
}) => (
  <>
    <ScrollToTop />
    <Routes>
      <Route path="/theme" element={<Navigate to="/components" replace />} />
      <Route
        path={"/embed/obsidian-sidebar"}
        element={
          <Navigate
            to={`/dashboard?${new URLSearchParams({
              [OBSIDIAN_SIDEBAR_HOST_QUERY_PARAM]:
                OBSIDIAN_SIDEBAR_HOST_QUERY_VALUE,
            }).toString()}`}
            replace={true}
          />
        }
      />
      <Route
        path={`${DASHBOARD_PATH}/*`}
        element={<DashboardRoute dashboardBoot={dashboardBoot} />}
      />
      <Route path={"/search"} element={<SearchRoute />} />
      <Route path={"/ask/*"} element={<AskRoute />} />
      <Route path={"/summarize/*"} element={<ExternalUrlRoute />} />
      <Route path={"/transcribe/*"} element={<ExternalUrlRoute />} />
      <Route path={"/note/:noteId"} element={<NoteRoute />} />
      <Route path={"/read/*"} element={<ReadRoute />} />
      <Route path={"/views/*"} element={<ViewRoute />} />
      <Route path={"/http://*"} element={<RootExternalUrlRoute />} />
      <Route path={"/https://*"} element={<RootExternalUrlRoute />} />
      <Route
        path={"/invite"}
        element={
          <AppSurfaceRoute
            title={"Memex Invite"}
            render={() => (
              <SharedInviteRoute
                buildAuthRedirectPath={buildAuthRedirectPath}
              />
            )}
          />
        }
      />
      <Route
        path={"/mobile-content-script-bridge"}
        element={
          <AppSurfaceRoute
            title={"Memex Mobile Bridge"}
            render={({ context }) => (
              <MobileContentScriptBridgePage context={context} />
            )}
            setupOptions={{
              disableExtensionAuthSync: true,
              disableAuthBootstrap: true,
              skipAuthBootGate: true,
            }}
          />
        }
      />
      <Route
        path={"/landing-sidebar-demo"}
        element={<LegacyLandingDemoRedirect surface="web" />}
      />
      <Route
        path={"/landing-youtube-demo"}
        element={<LegacyLandingDemoRedirect surface="youtube" />}
      />
      <Route
        path={CHECKOUT_PATH}
        element={
          <AppSurfaceRoute
            title={"Memex Checkout"}
            render={({ context }) => (
              <CheckoutRoute
                context={context}
                loadingFallback={<FullPageLoadingFallback />}
              />
            )}
          />
        }
      />
      <Route
        path="/upgradeSuccessful"
        element={
          <Suspense fallback={null}>
            <UpgradeSuccessPage />
          </Suspense>
        }
      />
      <Route path={AUTH_PATH} element={<AuthRoutePage />} />
      <Route
        path={"/auth/extension-pairing"}
        element={
          <AppSurfaceRoute
            title={"Connect browser extension"}
            render={({ context }) => (
              <ExtensionPairingPage auth={context.bgModules.auth} />
            )}
          />
        }
      />
      <Route
        path={"/admin/*"}
        element={<Navigate to={MEMEX_ADMIN_SETTINGS_PATH} replace />}
      />
      <Route
        path={"/migrate"}
        element={
          <AppSurfaceRoute
            title={"Migrate to Memex"}
            setupOptions={{ skipAuthBootGate: true }}
            render={({ context }) => <MigrationPage context={context} />}
          />
        }
      />
      <Route
        path={"/get-started"}
        element={
          <AppSurfaceRoute
            title={"Memex Onboarding"}
            render={() => <GetStartedPage />}
          />
        }
      />
      <Route
        path={"/onboarding"}
        element={<RedirectWithSearch to="/get-started" />}
      />
      <Route
        path={"/integrations"}
        element={
          <AppSurfaceRoute
            title={"Memex Integrations"}
            render={() => <IntegrationsPage />}
          />
        }
      />
      <Route path={"/login"} element={<AuthRoutePage />} />
      <Route
        path={"/components"}
        element={
          <>
            <AppPageTitle title="Memex Component Library" />
            <main className="ui-page-content">
              <Suspense fallback={null}>
                <ComponentLibraryPage />
              </Suspense>
            </main>
          </>
        }
      />
      <Route path={"*"} element={<Navigate to={DASHBOARD_PATH} replace />} />
    </Routes>
  </>
);
const RedirectWithSearch: FC<{ to: string }> = ({ to }) => {
  const location = useLocation();
  return <Navigate to={{ pathname: to, search: location.search }} replace />;
};
const WebsiteProviders: FC<{
  app?: App;
  children: ReactNode;
}> = ({ children, app = getPublicWebApp() }) => {
  const fallbackTheme = (() => getInitialWebsiteTheme())();
  return (
    <FrontendAppProvider app={app}>
      <ThemeProvider
        defaultTheme={fallbackTheme}
        icons={ICON_EXT_PATH_REGISTRY}
      >
        <FontLoader />
        {children}
      </ThemeProvider>
    </FrontendAppProvider>
  );
};
const RouteToastProvider: FC<{ children: ReactNode }> = ({ children }) => (
  <ResponsiveToastProvider {...getRouteToastLayout(useLocation())}>
    {children}
  </ResponsiveToastProvider>
);
const WebsiteApp: FC<{ dashboardBoot?: DashboardBoot }> = ({
  dashboardBoot,
}) => (
  <WebsiteProviders>
    <BrowserRouter>
      <RouteToastProvider>
        <AppRoutes dashboardBoot={dashboardBoot} />
      </RouteToastProvider>
    </BrowserRouter>
  </WebsiteProviders>
);
export default WebsiteApp;
