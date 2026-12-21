import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { CachedLoad } from "./cached-load.js";

function createDeferred<Value = void>() {
  let resolve!: (value: Value) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<Value>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

const run = (work: () => Promise<void>) => work();
const runEffect = (work: () => Effect.Effect<void, unknown>) =>
  Effect.runPromise(work());

describe("CachedLoad compatibility", () => {
  it("preserves work() synchronous start, deduplication, error identity, and queue recovery", async () => {
    const controller = new AbortController();
    const firstGate = createDeferred<string>();
    const secondGate = createDeferred<string>();
    const started: string[] = [];
    const stored = new Map<string, string>();

    const cache = new CachedLoad<string, string>({
      signal: controller.signal,
      run: (work) => work(),
      fetch: (key) => {
        started.push(key);
        return key === "a" ? firstGate.promise : secondGate.promise;
      },
      store: (key, value) => {
        stored.set(key, value);
      },
    });

    const first = cache.ensure("a");
    const duplicate = cache.ensure("a");
    expect(duplicate).toBe(first);
    expect(started).toEqual(["a"]);

    const queued = cache.ensure("b");
    expect(started).toEqual(["a"]);

    const originalError = Object.assign(new Error("Request failed"), {
      code: "UNAVAILABLE",
    });
    firstGate.reject(originalError);

    await expect(first).rejects.toBe(originalError);
    expect(stored.has("a")).toBe(false);

    secondGate.resolve("value-b");
    await queued;
    expect(started).toEqual(["a", "b"]);
    expect(stored.get("b")).toBe("value-b");
  });

  it("supports await work(), work().catch(...), synchronous fetch throws, and lazy execution", async () => {
    const controller = new AbortController();
    let fetchCalls = 0;
    const skipped = new CachedLoad<void, string>({
      signal: controller.signal,
      run: () => Promise.resolve(),
      fetch: () => {
        fetchCalls += 1;
        return Promise.resolve("unused");
      },
      store: () => undefined,
    });
    await skipped.ensure();
    expect(fetchCalls).toBe(0);

    const syncError = new Error("Sync fetch error");
    const awaitRunner = new CachedLoad<void, string>({
      signal: controller.signal,
      run: async (work) => {
        await work();
      },
      fetch: () => {
        throw syncError;
      },
      store: () => undefined,
    });
    await expect(awaitRunner.ensure()).rejects.toBe(syncError);

    const rejection = { reason: "custom-rejection" };
    const caughtErrors: unknown[] = [];
    let attempt = 0;
    let storedValue: string | null = null;
    const catchRunner = new CachedLoad<void, string>({
      signal: controller.signal,
      run: (work) =>
        work().catch((error: unknown) => {
          caughtErrors.push(error);
        }),
      fetch: () => {
        attempt += 1;
        return attempt === 1
          ? Promise.reject(rejection)
          : Promise.resolve("recovered");
      },
      store: (_key, value) => {
        storedValue = value;
      },
    });

    await catchRunner.ensure();
    expect(caughtErrors).toHaveLength(1);
    expect(caughtErrors[0]).toBe(rejection);
    expect(storedValue).toBe(null);

    await catchRunner.ensure();
    expect(attempt).toBe(2);
    expect(storedValue).toBe("recovered");
  });

  it("aborts and retries a load after a write", async () => {
    const owner = new AbortController();
    const signals: AbortSignal[] = [];
    const gates = [createDeferred<string>(), createDeferred<string>()];
    const stored: string[] = [];

    const cache = new CachedLoad<string, string>({
      signal: owner.signal,
      run: (work) => work(),
      fetch: (_key, signal) => {
        signals.push(signal);
        const gate = gates[signals.length - 1];
        return gate ? gate.promise : Promise.resolve("unexpected");
      },
      store: (_key, value) => {
        stored.push(value);
      },
    });

    const loadP = cache.ensure("item-1");
    expect(signals).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(false);

    cache.writeMerged();
    expect(signals[0]?.aborted).toBe(true);
    gates[0]?.resolve("stale");
    gates[1]?.resolve("fresh");
    await loadP;
    expect(signals).toHaveLength(2);
    expect(signals[1]?.aborted).toBe(false);
    expect(stored).toEqual(["fresh"]);
  });

  it("aborts an active load and skips queued work on reset", async () => {
    const owner = new AbortController();
    const stored: string[] = [];
    const resetGate = createDeferred<string>();
    const queuedCalls: string[] = [];
    let resetSignal: AbortSignal | undefined;
    const resetCache = new CachedLoad<string, string>({
      signal: owner.signal,
      run: (work) => work(),
      fetch: (key, signal) => {
        queuedCalls.push(key);
        resetSignal = signal;
        return resetGate.promise;
      },
      store: (_key, value) => {
        stored.push(value);
      },
    });

    const first = resetCache.ensure("one");
    const second = resetCache.ensure("two");
    expect(queuedCalls).toEqual(["one"]);
    expect(resetSignal?.aborted).toBe(false);

    resetCache.reset();
    expect(resetSignal?.aborted).toBe(true);
    await Promise.all([first, second]);
    resetGate.resolve("after-reset");
    expect(queuedCalls).toEqual(["one"]);
    expect(stored).toEqual([]);
  });

  it("settles a load when its owner stops, even if the fetch ignores abort", async () => {
    const owner = new AbortController();
    const stored: string[] = [];
    const abortGate = createDeferred<string>();
    let abortSignal: AbortSignal | undefined;
    const abortCache = new CachedLoad<void, string>({
      signal: owner.signal,
      run: (work) => work(),
      fetch: (_key, signal) => {
        abortSignal = signal;
        return abortGate.promise;
      },
      store: (_key, value) => {
        stored.push(value);
      },
    });

    const abortedLoad = abortCache.ensure();
    expect(abortSignal?.aborted).toBe(false);
    owner.abort();
    expect(abortSignal?.aborted).toBe(true);
    await abortedLoad;
    expect(stored).toEqual([]);
  });

  it("lets the Effect runner decide when to start a fetch", async () => {
    let fetchCalls = 0;
    const controller = new AbortController();
    const lazyEffectCache = new CachedLoad<void, string>({
      signal: controller.signal,
      runEffect: (work) => {
        const effect = work();
        expect(Effect.isEffect(effect)).toBe(true);
        return Promise.resolve();
      },
      fetch: () => {
        fetchCalls += 1;
        return Effect.succeed("lazy");
      },
      store: () => undefined,
    });
    await lazyEffectCache.ensure();
    expect(fetchCalls).toBe(0);
  });

  it("keeps the Promise and Effect runner contracts separate", async () => {
    const props = {
      signal: new AbortController().signal,
      fetch: () => Promise.resolve("ok"),
      store: () => undefined,
    };
    await expect(
      new CachedLoad({ ...props, runEffect }).ensure(),
    ).resolves.toBeUndefined();
    // @ts-expect-error Only one runner can own the load.
    void new CachedLoad({ ...props, run, runEffect });
    // @ts-expect-error A runner is required.
    void new CachedLoad(props);
    // @ts-expect-error A Promise runner expects a Promise factory.
    void new CachedLoad({ ...props, run: runEffect });
    // @ts-expect-error An Effect runner expects a lazy Effect factory.
    void new CachedLoad({ ...props, runEffect: run });
  });
});
