import { Suspense, lazy, type FC } from "react";
import { useFrontendApp } from "@/features/core/ui/frontend-app-context";
import { useOptionsContext } from "@/features/core/live/ui/options-script-context-provider";
import { useUICapabilities } from "@/features/core/live/ui/ui-capabilities";
import { lazySearchResultCards } from "@/features/core/live/ui/lazy-ui-modules";
import { createWebsiteKindleClippingsToolLandingLogicDependencies } from "./website-tool-landing-dependencies";

const KindleClippingsToolLanding = lazy(() =>
  // The tool shows the books as result cards, so both load together.
  Promise.all([
    import("./kindle-clippings-tool-landing"),
    lazySearchResultCards.load(),
  ]).then(([m]) => ({ default: m.KindleClippingsToolLanding })),
);
export const WebsiteKindleClippingsToolLanding: FC = () => {
  const { bgModules } = useOptionsContext();
  const { browserFile } = useFrontendApp().services;
  const uiCapabilities = useUICapabilities();
  const createLogicDependencies = () =>
    createWebsiteKindleClippingsToolLandingLogicDependencies({
      kindleImport: bgModules.kindleImport,
      persistence: bgModules.kindleClippingsTool,
      imageSupport: bgModules.imageSupport,
      uiCapabilities,
      browserFile,
    });
  return (
    <Suspense fallback={null}>
      <KindleClippingsToolLanding
        createLogicDependencies={createLogicDependencies}
        bgModules={bgModules}
      />
    </Suspense>
  );
};
