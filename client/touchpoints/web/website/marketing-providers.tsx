import type { FC, ReactNode } from "react";

import { ThemeProvider } from "@/features/ui-theme/ui/provider";
import { ICON_EXT_PATH_REGISTRY } from "@/features/icons/utils/constants";
import { ExtUIContext } from "@/features/core/live/ui/context-provider";
import { OptionsContextProvider } from "@/features/core/live/ui/options-script-context-provider";
import { SEOProvider } from "@/features/core/ui/website-seo";
import type { ResolvedSEOMeta } from "@/features/core/ui/website-seo";
import { FrontendAppProvider } from "@/features/core/ui/frontend-app-context";
import { getPublicWebsiteRuntime } from "./marketing-runtime";
import { WebsiteDependenciesContext } from "@/features/core/ui/website-dependencies";

export const MarketingProviders: FC<{
  runtime?: ReturnType<typeof getPublicWebsiteRuntime>;
  children: ReactNode;
  onCollectSEO?: ((meta: ResolvedSEOMeta) => void) | null;
}> = ({
  children,
  onCollectSEO = null,
  runtime = getPublicWebsiteRuntime(),
}) => {
  const { app, website, marketingUIContext } = runtime;

  return (
    <FrontendAppProvider app={app}>
      <WebsiteDependenciesContext.Provider value={website}>
        <ThemeProvider defaultTheme="dark" icons={ICON_EXT_PATH_REGISTRY}>
          <ExtUIContext.Provider value={marketingUIContext}>
            <SEOProvider onCollect={onCollectSEO}>
              <OptionsContextProvider>{children}</OptionsContextProvider>
            </SEOProvider>
          </ExtUIContext.Provider>
        </ThemeProvider>
      </WebsiteDependenciesContext.Provider>
    </FrontendAppProvider>
  );
};
