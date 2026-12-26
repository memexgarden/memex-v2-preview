import { normalizeUrl } from "@app/common/features/core/utils/url-utils/normalize";
import { checkContentScriptAlive } from "./check-content-script-alive";
import type { PageInteractionsBackgroundDeps } from "./operation-context";

async function notifyTabUrlChange(
  params: {
    deps: PageInteractionsBackgroundDeps;
    getLastNotifiedUrls: () => ReadonlyMap<number, string>;
    setLastNotifiedUrls: (lastNotifiedUrls: Map<number, string>) => void;
  },
  tabId: number,
  url: string,
  options: { isHistoryUpdate?: boolean } = {},
) {
  const { deps } = params;
  const normalized_url = normalizeUrl(url);
  if (
    normalized_url.startsWith("chrome-extension://") ||
    normalized_url.startsWith("moz-extension://") ||
    normalized_url.startsWith("about:")
  ) {
    return;
  }

  const lastNotified = params.getLastNotifiedUrls().get(tabId);
  if (lastNotified === normalized_url) {
    return;
  }

  // Update the state immediately to prevent race conditions
  params.setLastNotifiedUrls(
    new Map(params.getLastNotifiedUrls()).set(tabId, normalized_url),
  );

  // Strategy 3: Liveness check - ping the content script to see if it's already running
  // If it responds, it's an existing page that just changed its URL (SPA transition)
  const isExistingPage = await checkContentScriptAlive(deps, tabId);

  // If it's not an existing page AND not a history update, it's a fresh page load
  // Fresh loads will initialize themselves, so we don't need to notify
  if (!isExistingPage && !options.isHistoryUpdate) {
    return;
  }

  deps
    .contentScriptRpcClient({ tabId })
    .navigation.handleUrlChanged({
      url,
      wasSPAUpdate: isExistingPage || options.isHistoryUpdate,
    })
    .catch((err) => {
      // Ignore errors (e.g. tab closed or no content script)
    });
}

/** Tracks the URL of each tab, and tells the content script of a change. */
export function registerTabUrlListeners(params: {
  deps: PageInteractionsBackgroundDeps;
  getLastNotifiedUrls: () => ReadonlyMap<number, string>;
  setLastNotifiedUrls: (lastNotifiedUrls: Map<number, string>) => void;
  removeForTab: (tabId: number) => void;
  registerCleanup: (cleanup: () => void) => void;
}): void {
  const { deps, removeForTab, registerCleanup } = params;
  // Catch the initial commit of a new page to set the baseline URL.
  // This ensures we don't treat redundant load events as SPA transitions.
  // It comes first, so the baseline of a held event exists before the others.
  registerCleanup(
    deps.browser.onNavigationCommitted((details) => {
      if (details.frameId !== 0) {
        return;
      }
      params.setLastNotifiedUrls(
        new Map(params.getLastNotifiedUrls()).set(
          details.tabId,
          normalizeUrl(details.url),
        ),
      );
    }),
  );
  // Only the first listener gets a held event. The subscriptions of the tab
  // are then those of the new page, so a held event must not remove them.
  registerCleanup(
    deps.browser.onNavigationCommitted((details) => {
      if (details.frameId === 0) removeForTab(details.tabId);
    }),
  );

  // Add this to catch SPA/History API transitions (YouTube, Twitter, etc.)
  registerCleanup(
    deps.browser.onHistoryStateUpdated((details) => {
      if (details.frameId !== 0) {
        return;
      }
      void notifyTabUrlChange(params, details.tabId, details.url, {
        isHistoryUpdate: true,
      });
    }),
  );

  registerCleanup(
    deps.browser.onTabUpdated(({ tabId, changedUrl, url }) => {
      if (!changedUrl || !url) {
        return;
      }

      void notifyTabUrlChange(params, tabId, url);
    }),
  );

  registerCleanup(
    deps.browser.onTabRemoved((tabId) => {
      const lastNotifiedUrls = new Map(params.getLastNotifiedUrls());
      lastNotifiedUrls.delete(tabId);
      params.setLastNotifiedUrls(lastNotifiedUrls);
      removeForTab(tabId);
    }),
  );
}
