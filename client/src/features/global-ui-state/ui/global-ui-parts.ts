import type { GlobalUIHost } from "./global-ui-host";
import { GlobalUIOverlayController } from "./global-ui-overlay-controller";

/** Creates the parts that BaseGlobalUILogic delegates to. */
export function createGlobalUIParts(host: GlobalUIHost) {
  return {
    overlays: new GlobalUIOverlayController(host),
  };
}
