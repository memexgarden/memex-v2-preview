import { GlobalUISaveNotificationController } from "./global-ui-save-notification-controller";
import type { GlobalUIHost } from "./global-ui-host";
import { GlobalUIOverlayController } from "./global-ui-overlay-controller";

/** Creates the parts that BaseGlobalUILogic delegates to. */
export function createGlobalUIParts(host: GlobalUIHost) {
  return {
    saveNotification: new GlobalUISaveNotificationController(host),
    overlays: new GlobalUIOverlayController(host),
  };
}
