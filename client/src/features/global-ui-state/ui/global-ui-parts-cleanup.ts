import type { GlobalUIHost } from "./global-ui-host";
import type { GlobalUIParts } from "./global-ui-parts";

/**
 * Stops the timers, listeners and Realtime subscriptions of the global UI
 * parts when the Logic cleans up.
 */
export function cleanUpGlobalUIParts({
  parts,
  fullScreenOverlayStore,
  bgModules,
  services,
  cleanupRpcServer,
}: {
  parts: GlobalUIParts;
  fullScreenOverlayStore: GlobalUIHost["fullScreenOverlayStore"];
  bgModules: Pick<GlobalUIHost["bgModules"], "pageInteractions">;
  services: Pick<GlobalUIHost["services"], "globalUIBrowser">;
  cleanupRpcServer: () => void;
}): void {
  parts.boot.deferredBootBundlePending = false;
  parts.boot.deferredLibraryResourcesPending = false;
  parts.boot.deferredBootBundleCachedUserId = null;
  parts.boot.deferredBootBundleOptions = undefined;
  const resolveRelease = parts.boot.resolveDeferredBootRelease;
  parts.boot.resolveDeferredBootRelease = null;
  parts.boot.deferredBootReleasePromise = null;
  resolveRelease?.();
  parts.overlays.clearFullScreenOverlayCloseTimer();
  fullScreenOverlayStore.setState(null);
  parts.saveNotification.clearSaveNotificationTimers();
  for (const requestId of parts.saveNotification.feedSaveRequests.keys()) {
    parts.saveNotification.releaseFeedSaveRequest(requestId);
  }
  parts.bulkImport.stopSaveContentBulkImportPolling();
  parts.urlImports.dashboardUrlImportControllerInstance?.clear();
  for (const subscription of parts.contentProcessing.contentProcessingSubscriptions.values()) {
    if (subscription.retryId) {
      clearTimeout(subscription.retryId);
    }
    void bgModules.pageInteractions.unsubscribeFromContentProcessingRealtime({
      subscriptionId: subscription.subscriptionId,
    });
  }
  parts.contentProcessing.contentProcessingSubscriptions.clear();
  parts.contentChanges.teardownContentChangesSubscription();

  cleanupRpcServer();
  parts.backgroundListeners.unsubscribeBgListeners?.();
  parts.backgroundListeners.unsubscribeVisibilityListener?.();
  parts.overlays.cleanUpEscapeListeners?.();
  parts.preferences.unsubscribeResizeListener?.();
  parts.preferences.unsubscribeSystemThemeListener?.();
  parts.preferences.unsubscribeMobileShellThemeListener?.();
  parts.overlays.unsubscribeMobileDashboardBackListener?.();
  services.globalUIBrowser.removeBeforeUnloadListener(
    parts.tabGuards.handleBeforeUnload,
  );

  parts.backgroundListeners.unsubscribeBgListeners = null;
  parts.backgroundListeners.unsubscribeVisibilityListener = null;
  parts.overlays.cleanUpEscapeListeners = null;
  parts.preferences.unsubscribeResizeListener = null;
  parts.preferences.unsubscribeSystemThemeListener = null;
  parts.preferences.unsubscribeMobileShellThemeListener = null;
  parts.overlays.unsubscribeMobileDashboardBackListener = null;
}
