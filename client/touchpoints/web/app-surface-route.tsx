import { Suspense, useEffect, type FC, type ReactNode } from "react";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import { useLogic } from "@/features/core/logic/use-logic";
import {
  type WebAppRouteModuleLoader,
  type WebsiteContextLogicInputs,
} from "./website-context-logic";
import {
  WebAppRouteKeyboardShortcutsLogic,
  type RouteReadyAnnouncement,
} from "@/features/keyboard-shortcuts/ui/web-app-route-keyboard-shortcuts-logic";
import { isDashboardRootPath } from "@/features/dashboard/utils/is-forced-mobile-dashboard";
import { postMobileWebViewReady } from "@/features/mobile-browser/ui/mobile-browser-messages";
import { isAuthLikePath } from "./web-app-boot-state";
import {
  WebAppWrapper,
  type WebAppRouteOutletContext,
  type WebAppWrapperProps,
} from "./web-platform-boot-boundary";

const routeReadyAnnouncement: RouteReadyAnnouncement = {
  isNeeded: (pathname) =>
    !isDashboardRootPath(pathname) && !isAuthLikePath(pathname),
  post: () => postMobileWebViewReady("app"),
};
/** The module of a route that renders no code from another chunk. */
const loadNoRouteModule: WebAppRouteModuleLoader<undefined> = async () =>
  undefined;
export function AppPageTitle({ title }: { title: string }) {
  // Effect: keeps the browser tab title in step with the app route.
  useEffect(() => {
    document.title = title;
  }, [title]);
  return null;
}

interface AppSurfaceRouteBaseProps {
  title: string;
  loadingFallback?: ReactNode;
  renderBeforeLoad?: boolean;
  setupOptions?: WebAppWrapperProps<unknown>["setupOptions"];
}
/**
 * A route that renders code from another chunk on its first frame declares
 * the module in `routeModule`. Setup loads it next to the platform and
 * `render` gets it loaded, so the route does not suspend before that frame.
 */
type AppSurfaceRouteProps<RouteModule> = AppSurfaceRouteBaseProps &
  (
    | {
        routeModule?: undefined;
        initialBoot?: undefined;
        render: (routeContext: WebAppRouteOutletContext) => ReactNode;
      }
    | {
        routeModule: WebAppRouteModuleLoader<RouteModule>;
        initialBoot?: WebsiteContextLogicInputs<RouteModule>["initialBoot"];
        render: (
          routeContext: WebAppRouteOutletContext,
          routeModule: RouteModule,
        ) => ReactNode;
      }
  );
/**
 * Starts the keyboard shortcuts. Placed after the route's content inside its
 * Suspense boundary, it mounts only together with that content.
 */
const WebAppRouteKeyboardShortcuts: FC<{
  context: OptionsContextType;
}> = ({ context }) => {
  useLogic({
    LogicClass: WebAppRouteKeyboardShortcutsLogic,
    deps: {
      routeReadyAnnouncement,
      keyboardShortcuts: context.services.keyboardShortcuts,
      bgModules: context.bgModules,
      events: context.events,
    },
  });
  return null;
};
export function AppSurfaceRoute<RouteModule>({
  routeModule,
  initialBoot,
  render,
  loadingFallback,
  renderBeforeLoad,
  title,
  setupOptions,
}: AppSurfaceRouteProps<RouteModule>) {
  const renderRouteContent = (
    routeContext: WebAppRouteOutletContext,
    content: ReactNode,
  ) => (
    <Suspense fallback={loadingFallback ?? null}>
      {content}
      <WebAppRouteKeyboardShortcuts context={routeContext.context} />
    </Suspense>
  );
  // Both branches render the same wrapper, so a route that switches between
  // them keeps its platform context.
  return (
    <>
      <AppPageTitle title={title} />
      {routeModule == null ? (
        <WebAppWrapper
          routeModule={loadNoRouteModule}
          loadingFallback={loadingFallback}
          renderBeforeLoad={renderBeforeLoad}
          setupOptions={setupOptions}
        >
          {(routeContext) =>
            renderRouteContent(routeContext, render(routeContext))
          }
        </WebAppWrapper>
      ) : (
        <WebAppWrapper
          routeModule={routeModule}
          initialBoot={initialBoot}
          loadingFallback={loadingFallback}
          renderBeforeLoad={renderBeforeLoad}
          setupOptions={setupOptions}
        >
          {(routeContext, loadedRouteModule) =>
            renderRouteContent(
              routeContext,
              render(routeContext, loadedRouteModule),
            )
          }
        </WebAppWrapper>
      )}
    </>
  );
}
