import { MessagePanel } from "@/features/core/ui/registry/message-panel/message-panel";
import { FrontendAppProvider } from "@/features/core/ui/frontend-app-context";
import {
  captureWebsiteSetupError,
  getWebsiteContextApp,
  startWebsiteContextApp,
  startWebsiteGlobalLogic,
} from "./frontend-app";
import type { FC, ReactNode } from "react";
import { FontLoader } from "@/features/ui-theme/ui/font-loader";
import { MemexThemeProvider } from "@/features/ui-theme/ui/memex-theme-provider";
import {
  ExtUIContextProvider,
  useUIContext,
} from "@/features/core/live/ui/context-provider";
import { OptionsContextProvider } from "@/features/core/live/ui/options-script-context-provider";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import { isForcedMobileDashboard } from "@/features/dashboard/utils/is-forced-mobile-dashboard";
import { FullPageLoadingFallback } from "@/features/auth/ui/full-page-loading";
import { ErrorBox } from "@/features/in-page-ui/ui/error-box";
import { isObsidianHostedDashboard } from "@/features/obsidian/utils/hosted-dashboard";
import {
  getDemoModeFromSearch,
  isAnonymousLandingDemoSearch,
} from "@/features/demo-mode/utils/config";
import type { DemoModeConfig } from "@app/common/features/demo-mode/types";
import { useLogic } from "@/features/core/logic/use-logic";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import {
  WebsiteContextLogic,
  type WebAppRouteModuleLoader,
  type WebsiteContextLogicInputs,
} from "./website-context-logic";
import { WebAppInner } from "./web-app-inner";
import { getInitialWebsiteTheme } from "./app-routes-helpers";

const LoadingFallback = FullPageLoadingFallback;
export interface WebAppRouteOutletContext {
  context: OptionsContextType;
}
const WebAppThemeBridge: FC<{
  context: OptionsContextType;
  children: ReactNode;
}> = ({ context, children }) => {
  const { globalLogic } = useUIContext();
  const fallbackTheme = (() => getInitialWebsiteTheme())();
  const globalState = useLogicState(globalLogic);
  const colorTheme = globalState.colorTheme ?? fallbackTheme;
  return (
    <MemexThemeProvider
      theme={colorTheme}
      defaultTheme={fallbackTheme}
      iconsService={context.services.icons}
    >
      <FontLoader />
      {children}
      <ErrorBox />
    </MemexThemeProvider>
  );
};
const loadWebPlatformSetup = () => import("./web-platform-setup");
export interface WebAppWrapperProps<RouteModule> {
  children: (
    routeContext: WebAppRouteOutletContext,
    routeModule: RouteModule,
  ) => ReactNode;
  initialBoot?: WebsiteContextLogicInputs<RouteModule>["initialBoot"];
  /** Loaded next to the platform; `children` renders once both are there. */
  routeModule: WebAppRouteModuleLoader<RouteModule>;
  /** Shown while the platform starts; `null` shows nothing. */
  loadingFallback?: ReactNode;
  renderBeforeLoad?: boolean;
  setupOptions?: {
    initialTheme?: "light" | "dark";
    disableExtensionAuthSync?: boolean;
    disableSystemThemeDetection?: boolean;
    deferAuthBootstrap?: boolean;
    disableAuthBootstrap?: boolean;
    skipAuthBootGate?: boolean;
    demoMode?: DemoModeConfig | null;
    anonymousLandingDemo?: boolean;
  };
}
function startRouteContext(context: OptionsContextType): () => void {
  const runtime = startWebsiteContextApp(context);
  startWebsiteGlobalLogic(context);
  return runtime.dispose;
}

export function WebAppWrapper<RouteModule>({
  children,
  routeModule,
  initialBoot,
  loadingFallback,
  renderBeforeLoad,
  setupOptions,
}: WebAppWrapperProps<RouteModule>) {
  const setupKey = JSON.stringify({
    disableExtensionAuthSync: setupOptions?.disableExtensionAuthSync,
    disableAuthBootstrap: setupOptions?.disableAuthBootstrap,
    disableSystemThemeDetection: setupOptions?.disableSystemThemeDetection,
    deferAuthBootstrap: setupOptions?.deferAuthBootstrap,
    demoMode: setupOptions?.demoMode,
    anonymousLandingDemo: setupOptions?.anonymousLandingDemo,
    initialTheme: setupOptions?.initialTheme,
  });
  const inputs: WebsiteContextLogicInputs<RouteModule> = {
    initialBoot,
    setupKey,
    loadRouteModule: routeModule,
    setup: async () => {
      const { setupWebPlatformContext } = await loadWebPlatformSetup();
      const demoMode =
        setupOptions?.demoMode ??
        getDemoModeFromSearch(window.location.search, "dashboard");
      const anonymousLandingDemo =
        setupOptions?.anonymousLandingDemo ??
        isAnonymousLandingDemoSearch(window.location.search);
      return setupWebPlatformContext({
        disableExtensionAuthSync:
          demoMode != null ||
          anonymousLandingDemo ||
          isForcedMobileDashboard(
            window.location.search,
            window.location.pathname,
          ) ||
          isObsidianHostedDashboard(window.location.search)
            ? true
            : setupOptions?.disableExtensionAuthSync,
        ...(setupOptions?.disableSystemThemeDetection !== undefined
          ? {
              disableSystemThemeDetection:
                setupOptions.disableSystemThemeDetection,
            }
          : {}),
        initialTheme: setupOptions?.initialTheme,
        deferAuthBootstrap: anonymousLandingDemo
          ? false
          : setupOptions?.deferAuthBootstrap,
        disableAuthBootstrap: setupOptions?.disableAuthBootstrap,
        demoMode,
        anonymousLandingDemo,
      });
    },
  };
  const { state: websiteContextState } = useLogic({
    LogicClass: WebsiteContextLogic<RouteModule>,
    deps: {
      startContext: startRouteContext,
      captureSetupError: captureWebsiteSetupError,
    },
    inputs,
  });
  const {
    context,
    routeModule: loadedRouteModule,
    setupState,
    routeModuleState,
  } = websiteContextState;
  if (setupState === "error" || routeModuleState === "error") {
    return (
      <MessagePanel
        title="Could not load this page"
        subtitle="Reload the page to try again."
      />
    );
  }
  const fallback =
    loadingFallback === undefined ? <LoadingFallback /> : loadingFallback;
  if (context == null) {
    return <>{fallback}</>;
  }
  // Setup loads the module with the context, so the route waits here only
  // for a module that it declared after setup started.
  const routeContent =
    loadedRouteModule?.load === routeModule
      ? children({ context }, loadedRouteModule.module)
      : fallback;
  return (
    <FrontendAppProvider app={getWebsiteContextApp(context)}>
      <ExtUIContextProvider
        {...context}
        globalState={undefined}
        lifecycle={"external"}
      >
        <OptionsContextProvider>
          <WebAppThemeBridge context={context}>
            <WebAppInner
              context={context}
              blockingLoader={loadingFallback}
              skipAuthBootGate={setupOptions?.skipAuthBootGate}
              renderBeforeLoad={renderBeforeLoad}
            >
              {routeContent}
            </WebAppInner>
          </WebAppThemeBridge>
        </OptionsContextProvider>
      </ExtUIContextProvider>
    </FrontendAppProvider>
  );
}
