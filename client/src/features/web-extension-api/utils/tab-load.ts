import { Effect } from "effect";

/** Waits until one tab has loaded. It fails when that tab closes. */
export function waitForTabLoad({
  tabs,
  tabId,
}: {
  tabs: Pick<typeof chrome.tabs, "get" | "onRemoved" | "onUpdated">;
  tabId: number;
}): Effect.Effect<void, unknown> {
  return Effect.suspend(() => {
    let stop = () => {};
    return Effect.callback<void, unknown>((resume) => {
      const onUpdated = (
        updatedTabId: number,
        changeInfo: { status?: string },
      ) => {
        if (updatedTabId === tabId && changeInfo.status === "complete") {
          resume(Effect.void);
        }
      };
      const onRemoved = (removedTabId: number) => {
        if (removedTabId === tabId) {
          resume(Effect.fail(new Error("The page closed before it loaded")));
        }
      };
      stop = () => {
        tabs.onUpdated.removeListener(onUpdated);
        tabs.onRemoved.removeListener(onRemoved);
      };
      tabs.onUpdated.addListener(onUpdated);
      tabs.onRemoved.addListener(onRemoved);
      // The tab can load or close before the listeners exist.
      tabs.get(tabId).then(
        (tab) => {
          if (tab.status === "complete") {
            resume(Effect.void);
          }
        },
        (error: unknown) => resume(Effect.fail(error)),
      );
    }).pipe(Effect.ensuring(Effect.sync(() => stop())));
  });
}
