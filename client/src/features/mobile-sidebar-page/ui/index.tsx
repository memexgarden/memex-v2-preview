import { Suspense, type ComponentType } from "react";
import { useLogic } from "@/features/core/logic/use-logic";
import { useLogicState } from "@app/common/features/core/logic/use-logic-state";
import { FontLoader } from "@/features/ui-theme/ui/font-loader";
import { MemexThemeProvider } from "@/features/ui-theme/ui/memex-theme-provider";
import type { OptionsContextType } from "@/features/core/live/options-script/types";
import { InPageSidebar } from "@/features/core/live/ui/ui-capabilities";
import { MobileSidebarPageLogic } from "./logic";
import type { MobileSidebarLayout, MobileSidebarPageRuntime } from "../types";

export type { MobileSidebarLayout } from "../types";

/**
 * The mobile sidebar view: the full sidebar as a panel that fills its
 * WebView. On a phone it is the sidebar's own bottom sheet over a
 * transparent page; on tablets and desktops the sidebar fills a panel next
 * to the website view. The page's header and footer stay in the page.
 */
export function MobileSidebarPage(props: {
  context: OptionsContextType;
  layout: MobileSidebarLayout;
  runtime: MobileSidebarPageRuntime;
  ErrorBox: ComponentType;
  DashboardFullScreenOverlayHost: ComponentType<{ isMobilePhone: boolean }>;
}) {
  const { context, layout, runtime, ErrorBox, DashboardFullScreenOverlayHost } =
    props;
  const { logic, state } = useLogic({
    LogicClass: MobileSidebarPageLogic,
    deps: { context, layout, window, runtime },
  });
  // Destructured callbacks keep React Compiler from treating `logic` as a ref.
  const { setPortalRoot, handleSidebarPanelChange } = logic;
  const globalState = useLogicState(context.globalLogic);
  const colorTheme = globalState.colorTheme;
  return (
    <MemexThemeProvider
      theme={colorTheme}
      defaultTheme={colorTheme}
      iconsService={context.services.icons}
    >
      <FontLoader />
      <div ref={setPortalRoot} />
      <InPageSidebar
        {...context}
        portalRoot={state.portalRoot ?? undefined}
        renderMode="mobile-browser"
        forceMobileSidebarLayout={layout === "overlay"}
        forceDesktopSidebarLayout={layout === "side"}
        onPanelVisibilityChange={handleSidebarPanelChange}
      />
      {state.hasFullScreenOverlay ? (
        <Suspense fallback={null}>
          <DashboardFullScreenOverlayHost
            isMobilePhone={layout === "overlay"}
          />
        </Suspense>
      ) : null}
      <ErrorBox />
    </MemexThemeProvider>
  );
}
