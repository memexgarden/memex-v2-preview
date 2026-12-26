import { lazyBackgroundModule } from "./lazy-module";
import { isExtensionServiceWorker, type BackgroundModuleDeps } from "./common";
import { setupCoreBackgroundModules } from "./core-modules";
import { createInPageStandbyBackground } from "@/features/core/live/create-in-page-standby-background";
import type { BackgroundModules } from "./types";

/**
 * Instantiates the full extension background module set.
 */
export function setupBackgroundModules(
  deps: BackgroundModuleDeps,
): BackgroundModules {
  const { errorHandling } = deps.services;
  const coreModules = setupCoreBackgroundModules(deps);
  return {
    ...coreModules,
    inPageStandby: createInPageStandbyBackground(deps, coreModules),
    substackImport: lazyBackgroundModule(
      errorHandling,
      async () => {
        const { setupSubstackImportBackground } =
          await import("./substack-import-modules");
        return setupSubstackImportBackground(deps);
      },
      {
        getStatus: "call",
        importFromUrl: "call",
      },
      // In the extension it listens for commands from Memex web app
      // pages, so it starts on boot there. Elsewhere it loads on its
      // first call.
      { initializeOnBoot: isExtensionServiceWorker },
    ).module,
  };
}
