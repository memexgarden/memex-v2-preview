/** Waits until one tab has loaded. It rejects when that tab closes. */
export function waitForTabLoad({
  tabs,
  tabId,
  timeoutMs,
}: {
  tabs: Pick<typeof chrome.tabs, "get" | "onRemoved" | "onUpdated">;
  tabId: number;
  timeoutMs: number;
}): Promise<"loaded" | "timed-out"> {
  let stop = () => {};
  return new Promise<"loaded" | "timed-out">((resolve, reject) => {
    const onUpdated = (
      updatedTabId: number,
      changeInfo: { status?: string },
    ) => {
      if (updatedTabId === tabId && changeInfo.status === "complete") {
        resolve("loaded");
      }
    };
    const onRemoved = (removedTabId: number) => {
      if (removedTabId === tabId) {
        reject(new Error("The page closed before it loaded"));
      }
    };
    const timeout = setTimeout(() => resolve("timed-out"), timeoutMs);
    stop = () => {
      clearTimeout(timeout);
      tabs.onUpdated.removeListener(onUpdated);
      tabs.onRemoved.removeListener(onRemoved);
    };
    tabs.onUpdated.addListener(onUpdated);
    tabs.onRemoved.addListener(onRemoved);
    // The tab can load or close before the listeners exist.
    tabs.get(tabId).then((tab) => {
      if (tab.status === "complete") {
        resolve("loaded");
      }
    }, reject);
  }).finally(() => stop());
}
