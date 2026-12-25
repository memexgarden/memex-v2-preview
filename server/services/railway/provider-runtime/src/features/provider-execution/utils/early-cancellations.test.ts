import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EarlyCancellations } from "./early-cancellations";

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockReturnValue(undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const limits = { lifetimeMs: 1_000, maxEntries: 3, maxEntriesPerUser: 2 };

it("gives an entry once, and only to its user", () => {
  const early = new EarlyCancellations(limits);
  early.add("user-1", "RUN-1");
  expect(early.take("user-2", "run-1")).toBe(false);
  expect(early.take("user-1", "run-1")).toBe(true);
  expect(early.take("user-1", "run-1")).toBe(false);
});

it("forgets old entries at the next call and leaves no timer", () => {
  const early = new EarlyCancellations(limits);
  early.add("user-1", "run-1");
  vi.advanceTimersByTime(999);
  early.add("user-1", "run-2");
  expect(vi.getTimerCount()).toBe(0);
  vi.advanceTimersByTime(1);
  expect(early.take("user-1", "run-1")).toBe(false);
  expect(early.size).toBe(1);
  expect(early.take("user-1", "run-2")).toBe(true);
});

it("drops the oldest entry of a user at the limit of that user", () => {
  const early = new EarlyCancellations(limits);
  early.add("user-2", "run-0");
  for (const id of ["run-1", "run-2", "run-2", "run-3"])
    early.add("user-1", id);
  expect(early.size).toBe(3);
  expect(early.take("user-2", "run-0")).toBe(true);
  expect(early.take("user-1", "run-1")).toBe(false);
  expect(early.take("user-1", "run-2")).toBe(true);
  expect(early.take("user-1", "run-3")).toBe(true);
});

it("drops the oldest entry of all at the limit of the process", () => {
  const early = new EarlyCancellations(limits);
  for (const user of ["user-1", "user-2", "user-3", "user-4"])
    early.add(user, "run");
  expect(early.size).toBe(3);
  expect(early.take("user-1", "run")).toBe(false);
  expect(early.take("user-4", "run")).toBe(true);
});
