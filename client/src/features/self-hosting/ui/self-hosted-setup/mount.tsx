import type { ComponentProps, ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { FrontendAppProvider } from "@/features/core/ui/frontend-app-context";
import { OverlayEnvironmentProvider } from "@/features/core/ui/components/overlay";
import { IconsContext } from "@/features/icons/ui/provider";
import { ICON_EXT_PATH_REGISTRY } from "@/features/icons/utils/constants";
import { FontLoader } from "@/features/ui-theme/ui/font-loader";
import { ThemeProvider } from "@/features/ui-theme/ui/provider";

export type SetupPageApp = ComponentProps<typeof FrontendAppProvider>["app"];

export function mountSetupPage(app: SetupPageApp, page: ReactNode) {
  const root = document.getElementById("root");
  if (!root) throw new Error("Memex setup root element not found");
  const theme =
    window.localStorage.getItem("memex-ext-ui-theme") ??
    (window.matchMedia("(prefers-color-scheme: light)").matches
      ? "light"
      : "dark");
  createRoot(root).render(
    <FrontendAppProvider app={app}>
      <OverlayEnvironmentProvider anchor={root}>
        <ThemeProvider defaultTheme={theme === "light" ? "light" : "dark"}>
          <FontLoader />
          <IconsContext.Provider value={ICON_EXT_PATH_REGISTRY}>
            {page}
          </IconsContext.Provider>
        </ThemeProvider>
      </OverlayEnvironmentProvider>
    </FrontendAppProvider>,
  );
}
