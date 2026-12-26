import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPageScope } from "../utils/page-bridge/page-scope";
import {
  settlePageScopeWaiters,
  waitForPageScope,
  type PageScopeWaiter,
} from "./page-scope-waiters";

const openScope = (documentKey: string) =>
  createPageScope({
    documentKey,
    pageUrl: "https://news.example.com/story",
    title: "Story",
  });

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("page scope waiters", () => {
  it("answers only the calls of the resolved scope and stops their timers", async () => {
    const waiters: PageScopeWaiter[] = [];
    const resolved = openScope("document-1");
    const other = openScope("document-2");
    const otherSettled = vi.fn();
    const first = Effect.runPromise(waitForPageScope(waiters, resolved));
    Effect.runPromise(waitForPageScope(waiters, other)).then(
      otherSettled,
      otherSettled,
    );

    settlePageScopeWaiters(waiters, resolved);
    await expect(first).resolves.toBe(resolved);
    expect(otherSettled).not.toHaveBeenCalled();
    expect(waiters.map(({ scope }) => scope)).toEqual([other]);
    expect(vi.getTimerCount()).toBe(1);
  });

  it("forgets a call that waited too long", async () => {
    const waiters: PageScopeWaiter[] = [];
    const failure = expect(
      Effect.runPromise(waitForPageScope(waiters, openScope("document-1"))),
    ).rejects.toThrow("The page is not ready for Memex yet");
    await vi.advanceTimersByTimeAsync(15_000);
    await failure;
    expect(waiters).toEqual([]);
  });
});
