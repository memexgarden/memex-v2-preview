import type { GlobalUIParts } from "./global-ui-parts";

/**
 * Stops the timers, listeners and Realtime subscriptions of the global UI
 * parts when the Logic cleans up.
 */
export function cleanUpGlobalUIParts({
  parts,
  cleanupRpcServer,
}: {
  parts: GlobalUIParts;
  cleanupRpcServer: () => void;
}): void {
  parts.globalLoad.cleanUp();
  parts.boot.cleanUp();
  parts.overlays.cleanUp();
  parts.saveNotification.cleanUp();
  parts.bulkImport.cleanUp();
  parts.urlImports.cleanUp();
  parts.contentProcessing.cleanUp();
  parts.contentChanges.cleanUp();
  cleanupRpcServer();
  parts.backgroundListeners.cleanUp();
  parts.preferences.cleanUp();
  parts.tabGuards.cleanUp();
}
