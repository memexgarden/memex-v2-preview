// @vitest-environment happy-dom
import { Effect } from "effect";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { waitForPageLoad, waitForYouTubeTitle } from "./extract-page-metadata";

beforeEach(() => {
  vi.useFakeTimers();
  document.title = "First video - YouTube";
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** Counts the listeners that the wait adds and does not remove. */
function trackListeners(target: EventTarget) {
  const active = new Set<unknown>();
  const add = target.addEventListener.bind(target);
  const remove = target.removeEventListener.bind(target);
  vi.spyOn(target, "addEventListener").mockImplementation((type, listener) => {
    active.add(listener);
    add(type, listener);
  });
  vi.spyOn(target, "removeEventListener").mockImplementation(
    (type, listener) => {
      active.delete(listener);
      remove(type, listener);
    },
  );
  return active;
}

it("gives the title of the next video and releases its timers", async () => {
  const title = Effect.runPromise(waitForYouTubeTitle(document.title));
  document.title = "Second video - YouTube";
  await vi.advanceTimersByTimeAsync(100);

  await expect(title).resolves.toBe("Second video - YouTube");
  expect(vi.getTimerCount()).toBe(0);
});

it("gives the current title when no other title appears", async () => {
  const title = Effect.runPromise(waitForYouTubeTitle(document.title));
  await vi.advanceTimersByTimeAsync(10_000);

  await expect(title).resolves.toBe("First video - YouTube");
  expect(vi.getTimerCount()).toBe(0);
});

it("releases the title wait when its page leaves", async () => {
  const listeners = trackListeners(document);
  const page = new AbortController();
  const title = Effect.runPromiseExit(waitForYouTubeTitle(document.title), {
    signal: page.signal,
  });
  expect(listeners.size).toBe(1);
  expect(vi.getTimerCount()).toBeGreaterThan(0);

  page.abort();
  await title;

  expect(listeners.size).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
});

it("releases the document wait when its page leaves", async () => {
  vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
  const listeners = trackListeners(document);
  const windowListeners = trackListeners(window);
  const page = new AbortController();
  const load = Effect.runPromiseExit(waitForPageLoad(), {
    signal: page.signal,
  });
  expect([listeners.size, windowListeners.size]).toEqual([1, 1]);

  page.abort();
  await load;

  expect([listeners.size, windowListeners.size]).toEqual([0, 0]);
});
