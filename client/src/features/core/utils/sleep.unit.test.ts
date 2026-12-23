import { getEventListeners } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sleep } from "./sleep";

describe("sleep", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("yields to browser tasks even for a zero delay", async () => {
    let elapsed = false;
    let beforeSleep = false;
    setTimeout(() => {
      beforeSleep = true;
    }, 0);
    const wait = sleep(0).then(() => {
      elapsed = beforeSleep;
    });
    await vi.advanceTimersByTimeAsync(0);
    await wait;
    expect(elapsed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels only the requested wait and releases both listeners", async () => {
    const cancelled = new AbortController();
    const other = new AbortController();
    const first = sleep(500, cancelled.signal);
    const second = sleep(500, other.signal);
    cancelled.abort();
    await expect(first).rejects.toBe(cancelled.signal.reason);
    expect(getEventListeners(cancelled.signal, "abort")).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(500);
    await second;
    expect(vi.getTimerCount()).toBe(0);
    expect(getEventListeners(other.signal, "abort")).toHaveLength(0);
  });

  it("does not wait when the owner has already stopped", async () => {
    const owner = new AbortController();
    owner.abort();
    await expect(sleep(500, owner.signal)).rejects.toBe(owner.signal.reason);
    expect(vi.getTimerCount()).toBe(0);
  });
});
