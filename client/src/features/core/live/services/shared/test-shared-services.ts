import { TestLocalStorageService } from "@/features/local-storage/services/test-service";
import type { SharedServices, SharedServicesDeps } from "./types";
import { setupSharedServices } from ".";
import { WebExtensionService } from "@/features/web-extension-api/services/web-extension-service";

export interface Dependencies extends SharedServicesDeps {}

export function setupSharedTestServices(deps: Dependencies): SharedServices {
  const localStorage = new TestLocalStorageService();
  return {
    ...setupSharedServices(deps),
    localStorage,
    webExtension: new WebExtensionService({ runtime: deps.webExtAPIs.runtime }),
  };
}
