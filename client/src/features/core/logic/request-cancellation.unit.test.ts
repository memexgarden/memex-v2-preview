import { getEventListeners } from "node:events";
import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import { CachedLoad } from "./cached-load.js";
import { LatestRequest } from "./latest-request.js";

it("releases superseded requests and forwards owner cancellation without AbortSignal.any", () => {
  vi.stubGlobal("AbortSignal", {});
  const owner = new AbortController();
  const requests = new LatestRequest(owner.signal);
  const previous = requests.start();
  const current = requests.start();
  expect(previous.aborted).toBe(true);
  expect(getEventListeners(owner.signal, "abort")).toHaveLength(1);
  requests.cancel();
  expect(getEventListeners(owner.signal, "abort")).toHaveLength(0);
  expect(current.aborted).toBe(true);
  const last = requests.start();
  owner.abort(new Error("Owner stopped"));
  expect(last.reason).toBe(owner.signal.reason);
  expect(requests.start().reason).toBe(owner.signal.reason);
  expect(getEventListeners(owner.signal, "abort")).toHaveLength(0);
});

it("releases each cache attempt without AbortSignal.any", async () => {
  vi.stubGlobal("AbortSignal", {});
  const owner = new AbortController();
  const signals: AbortSignal[] = [];
  const cache = new CachedLoad<void, string>({
    signal: owner.signal,
    runEffect: (work) => Effect.runPromise(work()),
    fetch: (_key, signal) => {
      signals.push(signal);
      return signals.length === 1 ? Effect.succeed("loaded") : Effect.never;
    },
    store: () => undefined,
  });
  await cache.ensure();
  expect(getEventListeners(owner.signal, "abort")).toHaveLength(0);
  const pending = cache.refresh();
  owner.abort();
  await pending;
  expect(signals.map((signal) => signal.aborted)).toEqual([false, true]);
  expect(getEventListeners(owner.signal, "abort")).toHaveLength(0);
});
