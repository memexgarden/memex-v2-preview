import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { KindleImportBrowserService } from "@/features/kindle-import/services/kindle-import-browser-service";
import { createBrowserEvent } from "@/features/onboarding/logic/test-onboarding-background-logic";
import { SubstackImportBrowserService } from "@/features/substack-import/services/substack-import-browser-service";

const POST_URL = "https://on.substack.com/p/paid-post";

/** A browser whose windows each hold one tab. The first one has tab 1. */
function createBrowser() {
  const statuses = new Map<number, string>();
  const onUpdated = createBrowserEvent();
  const onRemoved = createBrowserEvent();
  const requireTab = (tabId: number) => {
    const status = statuses.get(tabId);
    if (!status) throw new Error(`No tab with id: ${tabId}.`);
    return status;
  };
  const webExtAPIs = {
    runtime: {},
    tabs: {
      onUpdated,
      onRemoved,
      get: async (tabId: number) => ({
        id: tabId,
        status: requireTab(tabId),
      }),
    },
    windows: {
      create: async () => {
        const id = statuses.size + 1;
        statuses.set(id, "loading");
        return { id, tabs: [{ id }] };
      },
      remove: async () => undefined,
    },
    scripting: {
      executeScript: async ({ target }: { target: { tabId: number } }) => {
        requireTab(target.tabId);
        return [{ result: `<html>tab ${target.tabId}</html>` }];
      },
    },
  } as unknown as typeof chrome;
  return {
    kindle: new KindleImportBrowserService({ webExtAPIs }),
    substack: new SubstackImportBrowserService({
      webExtension: webExtAPIs,
      isTrustedSender: () => true,
    }),
    open: (tabId: number) => void statuses.set(tabId, "loading"),
    load: (tabId: number) => {
      statuses.set(tabId, "complete");
      return onUpdated.emit(tabId, { status: "complete" });
    },
    close: (tabId: number) => {
      statuses.delete(tabId);
      return onRemoved.emit(tabId, { windowId: tabId, isWindowClosing: true });
    },
    listenerCount: () => onUpdated.listeners.size + onRemoved.listeners.size,
  };
}

/** What a wait has done so far, without a wait for its end. */
function track(work: Effect.Effect<unknown, unknown>) {
  const outcome = vi.fn();
  void Effect.runPromise(work).then(
    (value) => outcome("done", value),
    (error: Error) => outcome("failed", error.message),
  );
  return outcome;
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the wait for an import popup", () => {
  it("ends when the user closes the popup, and the wait for another tab continues", async () => {
    const browser = createBrowser();
    browser.open(1);
    browser.open(2);
    const closed = track(browser.kindle.waitForTabComplete(1));
    const other = track(browser.kindle.waitForTabComplete(2));
    await vi.advanceTimersByTimeAsync(0);

    await browser.close(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(closed).toHaveBeenCalledExactlyOnceWith(
      "failed",
      "The page closed before it loaded",
    );
    expect(other).not.toHaveBeenCalled();

    await browser.load(2);
    await vi.advanceTimersByTimeAsync(0);
    expect(other).toHaveBeenCalledExactlyOnceWith("done", undefined);
    expect(browser.listenerCount()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("reports a Kindle popup that does not load in time", async () => {
    const browser = createBrowser();
    browser.open(1);
    const wait = track(browser.kindle.waitForTabComplete(1));

    await vi.advanceTimersByTimeAsync(45_000);

    expect(wait).toHaveBeenCalledExactlyOnceWith(
      "failed",
      "Kindle sync popup timed out while loading",
    );
    expect(browser.listenerCount()).toBe(0);
  });

  it("fails a Substack post at once when the user closes its popup", async () => {
    const browser = createBrowser();
    const html = track(browser.substack.extractHtmlFromPopup(POST_URL));
    await vi.advanceTimersByTimeAsync(0);

    await browser.close(1);
    await vi.advanceTimersByTimeAsync(0);

    expect(html).toHaveBeenCalledExactlyOnceWith(
      "failed",
      "The page closed before it loaded",
    );
    expect(browser.listenerCount()).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("reads a Substack post that loaded before the wait started", async () => {
    const browser = createBrowser();
    const html = track(browser.substack.extractHtmlFromPopup(POST_URL));
    // The page loads while the window opens, before anyone listens.
    await browser.load(1);
    await vi.advanceTimersByTimeAsync(0);

    expect(html).toHaveBeenCalledExactlyOnceWith("done", "<html>tab 1</html>");
  });

  it("still reads a Substack post that keeps loading after 30 seconds", async () => {
    const browser = createBrowser();
    const html = track(browser.substack.extractHtmlFromPopup(POST_URL));

    await vi.advanceTimersByTimeAsync(30_000);

    expect(html).toHaveBeenCalledExactlyOnceWith("done", "<html>tab 1</html>");
    expect(browser.listenerCount()).toBe(0);
  });
});
