import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockWebExtAPIs } from "@/features/app-runtime/utils/web-ext-apis-mock";
import { BrowserConnectionService } from "@/features/connection/services/browser-connection-service";
import type { SaveContentFunctionInput } from "@app/common/features/page-interactions/handlers/types";
import { BrowserPageInteractionsService } from "../services/browser-page-interactions-service";
import {
  CONTENT_ID,
  makePageInteractionsRpc as make,
} from "./test-page-interactions-rpc";
import { createOutbox } from "./test-save-outbox";

const MINUTE = 60_000;
const STOPPED = Number.MAX_SAFE_INTEGER;
const page = {
  data: { url: "https://example.com/a" },
  responseMode: "receipt" as const,
};
const saved = { ok: true, processingRequestId: CONTENT_ID };
const unreachable = new TypeError("Failed to fetch");

/** The events of one browser page. */
class TestPage extends EventTarget {
  document = Object.assign(new EventTarget(), { visibilityState: "visible" });
  listenerCount = 0;

  constructor() {
    super();
    for (const target of [this, this.document]) {
      const add = target.addEventListener.bind(target);
      const remove = target.removeEventListener.bind(target);
      target.addEventListener = (...args: Parameters<typeof add>) => {
        this.listenerCount += 1;
        add(...args);
      };
      target.removeEventListener = (...args: Parameters<typeof remove>) => {
        this.listenerCount -= 1;
        remove(...args);
      };
    }
  }

  reconnect() {
    this.dispatchEvent(new Event("online"));
  }

  show(visibilityState: "visible" | "hidden") {
    this.document.visibilityState = visibilityState;
    this.document.dispatchEvent(new Event("visibilitychange"));
  }
}

const openPages: ReturnType<typeof make>["logic"][] = [];

/** The background of a web page, with the browser layer of the web app. */
async function openWebPage(outbox = createOutbox(), reply?: unknown) {
  const tab = new TestPage();
  vi.stubGlobal("window", tab);
  const rpc = make(undefined, navigator.locks, outbox);
  const browser = new BrowserPageInteractionsService({
    browser: new MockWebExtAPIs() as unknown as typeof chrome,
    getWindow: () => tab as unknown as Window,
  });
  Object.assign(rpc.browser, {
    onRepeatingAlarm: browser.onRepeatingAlarm.bind(browser),
    createRepeatingAlarm: browser.createRepeatingAlarm.bind(browser),
    onPageVisible: browser.onPageVisible.bind(browser),
  });
  Object.assign(rpc.connection, new BrowserConnectionService(), {
    listenOnline: BrowserConnectionService.prototype.listenOnline,
  });
  if (reply) rpc.callFunction.mockResolvedValue(reply);
  else rpc.callFunction.mockRejectedValue(unreachable);
  await rpc.logic.refreshForCurrentUser();
  openPages.push(rpc.logic);
  return { ...rpc, tab };
}

type WebPage = Awaited<ReturnType<typeof openWebPage>>;

/** Runs replays until the pause of the save is `minutes`. */
async function failUntilPauseIs(
  { logic, outbox }: Pick<WebPage, "logic" | "outbox">,
  minutes: number,
) {
  for (;;) {
    const [row] = await outbox.rows();
    if (row.nextRetryAt - Date.now() >= minutes * MINUTE) return;
    vi.setSystemTime(Math.max(Date.now(), row.nextRetryAt));
    await logic.replayQueuedSaveRequests();
  }
}

/** Waits for the running replays. This one can also send a due save. */
async function settle({ logic }: Pick<WebPage, "logic">) {
  await logic.replayQueuedSaveRequests();
}

/** Gives a replay time to run, without a replay of its own. */
async function wait({ outbox }: Pick<WebPage, "outbox">) {
  for (let read = 0; read < 20; read++) await outbox.rows();
}

beforeEach(() => {
  vi.useFakeTimers({
    toFake: [
      "Date",
      "setTimeout",
      "clearTimeout",
      "setInterval",
      "clearInterval",
    ],
  });
});
afterEach(async () => {
  while (openPages.length) await openPages.pop()?.cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("save outbox of a web page", () => {
  it("sends a queued save one time after the connection returns", async () => {
    const web = await openWebPage();
    await expect(web.logic.saveContentEntity(page)).rejects.toThrow();
    web.callFunction.mockClear().mockResolvedValue(saved);

    web.tab.reconnect();
    web.tab.reconnect();
    vi.advanceTimersByTime(1_000);
    await vi.waitFor(async () => expect(await web.outbox.rows()).toEqual([]));

    vi.advanceTimersByTime(20 * MINUTE);
    await settle(web);
    expect(web.callFunction).toHaveBeenCalledExactlyOnceWith(
      "save-content-entity",
      page,
      expect.anything(),
    );
  });

  it("sends a queued save again without an event of the browser", async () => {
    const web = await openWebPage();
    await expect(web.logic.saveContentEntity(page)).rejects.toThrow();
    web.callFunction.mockResolvedValue(saved);

    vi.advanceTimersByTime(5 * MINUTE);

    await vi.waitFor(async () => expect(await web.outbox.rows()).toEqual([]));
  });

  it("sends a due save when the hidden page is shown again", async () => {
    const web = await openWebPage();
    await expect(web.logic.saveContentEntity(page)).rejects.toThrow();
    web.callFunction.mockClear().mockResolvedValue(saved);

    web.tab.show("hidden");
    await Promise.resolve();
    expect(web.callFunction).not.toHaveBeenCalled();
    web.tab.show("visible");

    await vi.waitFor(async () => expect(await web.outbox.rows()).toEqual([]));
  });

  it("ends the long pause of an outage when the connection returns", async () => {
    const web = await openWebPage();
    await expect(web.logic.saveContentEntity(page)).rejects.toThrow();
    await failUntilPauseIs(web, 60);
    const sent = web.callFunction.mock.calls.length;
    const reports = web.captureError.mock.calls.length;

    // The first request after the reconnect still fails.
    web.tab.reconnect();
    vi.advanceTimersByTime(1_000);
    await vi.waitFor(() =>
      expect(web.callFunction).toHaveBeenCalledTimes(sent + 1),
    );
    await settle(web);
    const [row] = await web.outbox.rows();
    expect(row.nextRetryAt - Date.now()).toBeLessThanOrEqual(5 * MINUTE);
    expect(web.captureError).toHaveBeenCalledTimes(reports);

    web.callFunction.mockResolvedValue(saved);
    vi.advanceTimersByTime(5 * MINUTE);
    await vi.waitFor(async () => expect(await web.outbox.rows()).toEqual([]));
  });

  it("limits the requests of a connection that comes and goes", async () => {
    const web = await openWebPage();
    await expect(web.logic.saveContentEntity(page)).rejects.toThrow();
    await failUntilPauseIs(web, 60);
    web.callFunction.mockClear();

    for (let second = 0; second < 30; second++) {
      web.tab.reconnect();
      vi.advanceTimersByTime(1_000);
    }

    // The first one starts after a second, and the next ones 10 seconds apart.
    await vi.waitFor(() => expect(web.callFunction).toHaveBeenCalledTimes(3));
    await wait(web);
    expect(web.callFunction).toHaveBeenCalledTimes(3);
  });

  it("sends more saves than one batch after the connection returns", async () => {
    const web = await openWebPage();
    const urls = Array.from(
      { length: 30 },
      (_, i) => `https://example.com/${i}`,
    );
    for (const url of urls)
      await Effect.runPromise(
        web.outbox.storage.enqueueSaveRequest({
          functionName: "save-content-entity",
          publicOrigin: "o",
          payload: { ...page, data: { url } },
          userId: web.user.uid,
          now: Date.now(),
          attemptCount: 0,
          nextRetryAt: Date.now(),
        }),
      );
    web.callFunction.mockResolvedValue(saved);

    web.tab.reconnect();
    vi.advanceTimersByTime(1_000);

    await vi.waitFor(async () => expect(await web.outbox.rows()).toEqual([]), {
      timeout: 10_000,
    });
    expect(web.callFunction).toHaveBeenCalledTimes(urls.length);
  });

  it.each([
    ["arrived", { errorMessage: "Already saved", nextRetryAt: STOPPED }],
    ["was refused", { errorMessage: "Broken", nextRetryAt: STOPPED }],
    ["is on its way", undefined],
  ])("does not send a save that %s", async (_name, failure) => {
    const web = await openWebPage();
    const row = await Effect.runPromise(
      web.outbox.storage.enqueueSaveRequest({
        functionName: "save-content-entity",
        publicOrigin: "o",
        payload: page as SaveContentFunctionInput,
        userId: web.user.uid,
        now: Date.now(),
        attemptCount: 0,
        nextRetryAt: Date.now() + 5 * MINUTE,
      }),
    );
    if (failure)
      await Effect.runPromise(
        web.outbox.storage.markSaveRequestFailed({
          ...failure,
          id: row.id,
          now: Date.now(),
        }),
      );

    web.tab.reconnect();
    vi.advanceTimersByTime(1_000);
    await vi.waitFor(() => expect(web.outbox.reads.length).toBeGreaterThan(1));
    await settle(web);

    expect(web.callFunction).not.toHaveBeenCalled();
    expect(await web.outbox.rows()).toHaveLength(1);
  });

  describe("that a page left when it closed during its replay", () => {
    async function leaveLeasedSave() {
      const outbox = createOutbox();
      const closed = await openWebPage(outbox);
      await expect(closed.logic.saveContentEntity(page)).rejects.toThrow();
      await closed.logic.cleanup();
      await Effect.runPromise(
        outbox.storage.claimSaveRequests({
          userId: closed.user.uid,
          publicOrigin: "o",
          isDue: () => true,
          leaseUntil: Date.now() + 5 * MINUTE,
          limit: 1,
        }),
      );
      return outbox;
    }

    it("is sent when the next page opens", async () => {
      const outbox = await leaveLeasedSave();

      const next = await openWebPage(outbox, saved);

      expect(next.callFunction).toHaveBeenCalledOnce();
      expect(await outbox.rows()).toEqual([]);
    });

    it("waits when the background of the extension wakes up", async () => {
      const outbox = await leaveLeasedSave();
      const extension = make(undefined, navigator.locks, outbox);
      openPages.push(extension.logic);

      await extension.logic.refreshForCurrentUser();

      expect(extension.callFunction).not.toHaveBeenCalled();
      expect(await outbox.rows()).toHaveLength(1);
    });
  });

  it("sends a save one time when two tabs come back together", async () => {
    const outbox = createOutbox();
    const first = await openWebPage(outbox);
    const second = await openWebPage(outbox);
    await expect(first.logic.saveContentEntity(page)).rejects.toThrow();
    await failUntilPauseIs(first, 60);
    const send = vi.fn(async () => saved);
    first.callFunction.mockImplementation(send);
    second.callFunction.mockImplementation(send);

    first.tab.reconnect();
    second.tab.reconnect();
    vi.advanceTimersByTime(1_000);

    await vi.waitFor(async () => expect(await outbox.rows()).toEqual([]));
    await settle(first);
    await settle(second);
    expect(send).toHaveBeenCalledOnce();
  });

  it("keeps the save of an account that left while the page was offline", async () => {
    const web = await openWebPage();
    await expect(web.logic.saveContentEntity(page)).rejects.toThrow();
    web.callFunction.mockClear().mockResolvedValue(saved);
    const reconnect = async () => {
      const reads = web.getCurrentUser.mock.calls.length;
      web.tab.reconnect();
      vi.advanceTimersByTime(10_000);
      await vi.waitFor(() =>
        expect(web.getCurrentUser.mock.calls.length).toBeGreaterThan(reads),
      );
      await settle(web);
    };

    web.getCurrentUser.mockResolvedValue({ uid: "next" });
    await reconnect();
    web.getCurrentUser.mockResolvedValue(null);
    await reconnect();
    // The profile of the account is still there, but its session has ended.
    web.getCurrentUser.mockResolvedValue(web.user);
    web.getCurrentSession.mockResolvedValue(null);
    await reconnect();
    expect(web.callFunction).not.toHaveBeenCalled();
    expect(await web.outbox.rows()).toMatchObject([{ userId: web.user.uid }]);

    web.getCurrentSession.mockResolvedValue(web.session);
    await reconnect();
    expect(web.callFunction).toHaveBeenCalledOnce();
    expect(await web.outbox.rows()).toEqual([]);
  });

  it("has one schedule for each page and stops it on cleanup", async () => {
    const web = await openWebPage();
    await web.logic.refreshForCurrentUser();
    expect(web.tab.listenerCount).toBe(2);
    const reads = web.outbox.reads.length;
    vi.advanceTimersByTime(5 * MINUTE);
    await wait(web);
    expect(web.outbox.reads).toHaveLength(reads + 1);

    web.tab.reconnect();
    await web.logic.cleanup();
    vi.advanceTimersByTime(20 * MINUTE);
    await wait(web);

    expect(web.tab.listenerCount).toBe(0);
    expect(web.outbox.reads).toHaveLength(reads + 1);
  });
});
