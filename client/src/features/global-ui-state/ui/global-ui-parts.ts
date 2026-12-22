import type { GlobalUIHost, GlobalUILinks } from "./global-ui-host";
import { GlobalUIOverlayController } from "./global-ui-overlay-controller";
import { GlobalUISaveNotificationController } from "./global-ui-save-notification-controller";
import { GlobalUIContentCacheController } from "./global-ui-content-cache-controller";
import { GlobalUIBulkImportProgressController } from "./global-ui-bulk-import-progress-controller";
import { GlobalUIBulkImportCacheController } from "./global-ui-bulk-import-cache-controller";
import { GlobalUIContentChangesController } from "./global-ui-content-changes-controller";

/** The parts that BaseGlobalUILogic delegates to. */
export type GlobalUIParts = {
  overlays: GlobalUIOverlayController;
  saveNotification: GlobalUISaveNotificationController;
  contentCache: GlobalUIContentCacheController;
  bulkImport: GlobalUIBulkImportProgressController;
  bulkImportCache: GlobalUIBulkImportCacheController;
  contentChanges: GlobalUIContentChangesController;
};

/**
 * Creates the parts and links the members that one part calls on another.
 * A link calls the part when it runs, so the order of the parts does not
 * matter.
 */
export function createGlobalUIParts(host: GlobalUIHost): GlobalUIParts {
  const links: GlobalUILinks = {
    addContentEntitiesToCache: (...args) =>
      parts.contentCache.addContentEntitiesToCache(...args),
    applySaveContentBulkImportProgressItems: (...args) =>
      parts.bulkImport.applySaveContentBulkImportProgressItems(...args),
    ensureSaveContentBulkImportPolling: (...args) =>
      parts.bulkImport.ensureSaveContentBulkImportPolling(...args),
    persistSaveContentBulkImportProgressCache: (...args) =>
      parts.bulkImportCache.persistSaveContentBulkImportProgressCache(...args),
    setSaveContentBulkImportPollState: (...args) =>
      parts.bulkImport.setSaveContentBulkImportPollState(...args),
    stopSaveContentBulkImportPolling: (...args) =>
      parts.bulkImport.stopSaveContentBulkImportPolling(...args),
  };
  const deps = { ...host, ...links };
  const parts: GlobalUIParts = {
    overlays: new GlobalUIOverlayController(deps),
    saveNotification: new GlobalUISaveNotificationController(deps),
    contentCache: new GlobalUIContentCacheController(deps),
    bulkImport: new GlobalUIBulkImportProgressController(deps),
    bulkImportCache: new GlobalUIBulkImportCacheController(deps),
    contentChanges: new GlobalUIContentChangesController(deps),
  };
  return parts;
}
