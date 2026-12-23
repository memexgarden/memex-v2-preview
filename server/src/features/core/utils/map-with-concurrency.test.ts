import { Deferred, Effect, Exit, Result } from "effect";
import { describe, expect, test, vi } from "vitest";
import { RequestCancelledError, runBoundaryEffect } from "./boundary-effect";
import {
  mapMutationsWithConcurrencyEffect,
  mapReadsWithConcurrencyEffect,
  mapWithConcurrency,
} from "./map-with-concurrency";

describe("mapReadsWithConcurrencyEffect", () => {
  test("bounds concurrency and preserves input order when items finish out of order", async () => {
    const items = [0, 1, 2, 3, 4, 5];
    let active = 0;
    let maxActive = 0;
    const gates = items.map(() => Deferred.makeUnsafe<void>());

    const run = Effect.runPromise(
      mapReadsWithConcurrencyEffect({
        items,
        concurrency: 2,
        mapper: (item, index) =>
          Effect.gen(function* () {
            active += 1;
            maxActive = Math.max(maxActive, active);
            try {
              yield* Deferred.await(gates[index]);
              return `item-${item}`;
            } finally {
              active -= 1;
            }
          }),
      }),
    );

    await Promise.resolve();
    expect(maxActive).toBe(2);

    // Finish item 1 before item 0, and item 3 before item 2.
    await Effect.runPromise(Deferred.succeed(gates[1], undefined));
    await new Promise((resolve) => setTimeout(resolve, 10));
    await Effect.runPromise(Deferred.succeed(gates[0], undefined));
    await Effect.runPromise(Deferred.succeed(gates[3], undefined));
    await new Promise((resolve) => setTimeout(resolve, 10));
    await Effect.runPromise(Deferred.succeed(gates[2], undefined));
    await Effect.runPromise(Deferred.succeed(gates[5], undefined));
    await Effect.runPromise(Deferred.succeed(gates[4], undefined));

    await expect(run).resolves.toEqual([
      "item-0",
      "item-1",
      "item-2",
      "item-3",
      "item-4",
      "item-5",
    ]);
    expect(maxActive).toBe(2);
    expect(active).toBe(0);
  });

  test("returns an empty list for empty input and normalizes invalid concurrency", async () => {
    await expect(
      Effect.runPromise(
        mapReadsWithConcurrencyEffect({
          items: [],
          concurrency: 0,
          mapper: () => Effect.die("unexpected"),
        }),
      ),
    ).resolves.toEqual([]);

    let active = 0;
    let maxActive = 0;
    const result = await Effect.runPromise(
      mapReadsWithConcurrencyEffect({
        items: [10, 20, 30],
        concurrency: 0,
        mapper: (item) =>
          Effect.gen(function* () {
            active += 1;
            maxActive = Math.max(maxActive, active);
            yield* Effect.yieldNow;
            active -= 1;
            return item * 2;
          }),
      }),
    );

    expect(result).toEqual([20, 40, 60]);
    expect(maxActive).toBe(1);
  });

  test("fails fast by interrupting running peers and skipping remaining items", async () => {
    const started: number[] = [];
    const abortedPeers: number[] = [];
    const interruptedPeers: number[] = [];
    const failure = new Error("read-1-failed");
    const peerStarted = Deferred.makeUnsafe<void>();

    const result = await Effect.runPromise(
      Effect.result(
        mapReadsWithConcurrencyEffect({
          items: [0, 1, 2, 3],
          concurrency: 2,
          mapper: (item) =>
            Effect.gen(function* () {
              started.push(item);
              if (item === 0) {
                yield* Deferred.succeed(peerStarted, undefined);
                return yield* Effect.tryPromise({
                  try: (signal) =>
                    new Promise<number>((_resolve, reject) => {
                      signal.addEventListener(
                        "abort",
                        () => {
                          abortedPeers.push(item);
                          reject(signal.reason);
                        },
                        { once: true },
                      );
                    }),
                  catch: (error) => error,
                }).pipe(
                  Effect.onInterrupt(() =>
                    Effect.sync(() => {
                      interruptedPeers.push(item);
                    }),
                  ),
                );
              }
              if (item === 1) {
                yield* Deferred.await(peerStarted);
                return yield* Effect.fail(failure);
              }
              return item;
            }),
        }),
      ),
    );

    expect(result).toEqual(Result.fail(failure));
    expect(started).toEqual([0, 1]);
    expect(abortedPeers).toEqual([0]);
    expect(interruptedPeers).toEqual([0]);
  });

  test("cancels active peers and releases abort listeners on caller cancellation", async () => {
    const controller = new AbortController();
    const addSpy = vi.spyOn(controller.signal, "addEventListener");
    const removeSpy = vi.spyOn(controller.signal, "removeEventListener");

    const started: number[] = [];
    const aborted: number[] = [];
    const bothStarted = Deferred.makeUnsafe<void>();

    const pending = runBoundaryEffect(
      mapReadsWithConcurrencyEffect({
        items: [0, 1, 2, 3],
        concurrency: 2,
        mapper: (item) =>
          Effect.tryPromise({
            try: (signal) => {
              started.push(item);
              if (started.length === 2) {
                void Effect.runPromise(
                  Deferred.succeed(bothStarted, undefined),
                );
              }
              return new Promise<number>((_resolve, reject) => {
                signal.addEventListener(
                  "abort",
                  () => {
                    aborted.push(item);
                    reject(signal.reason);
                  },
                  { once: true },
                );
              });
            },
            catch: (error) => error,
          }),
      }),
      { signal: controller.signal },
    );

    await Effect.runPromise(Deferred.await(bothStarted));
    controller.abort();

    await expect(pending).rejects.toBeInstanceOf(RequestCancelledError);
    expect(started).toEqual([0, 1]);
    expect(aborted.toSorted((a, b) => a - b)).toEqual([0, 1]);
    expect(addSpy.mock.calls.length).toBeGreaterThan(0);
    expect(removeSpy.mock.calls.length).toBe(addSpy.mock.calls.length);
  });
});

describe("mapMutationsWithConcurrencyEffect and mapWithConcurrency", () => {
  test("bounds concurrency, preserves order, and runs each mutation once", async () => {
    const writeCounts = new Map<number, number>();
    let active = 0;
    let maxActive = 0;

    const results = await mapWithConcurrency({
      items: [0, 1, 2, 3, 4],
      concurrency: 2,
      mapper: async (item) => {
        writeCounts.set(item, (writeCounts.get(item) ?? 0) + 1);
        active += 1;
        maxActive = Math.max(maxActive, active);
        try {
          await new Promise((resolve) =>
            setTimeout(resolve, item % 2 === 0 ? 15 : 2),
          );
          return `saved-${item}`;
        } finally {
          active -= 1;
        }
      },
    });

    expect(results).toEqual([
      "saved-0",
      "saved-1",
      "saved-2",
      "saved-3",
      "saved-4",
    ]);
    expect(maxActive).toBe(2);
    expect([...writeCounts.entries()]).toEqual([
      [0, 1],
      [1, 1],
      [2, 1],
      [3, 1],
      [4, 1],
    ]);
  });

  test("drains already-started peer mutations on failure without starting remaining items or duplicating writes", async () => {
    const started: number[] = [];
    const completed: number[] = [];
    const writeCounts = new Map<number, number>();
    let peerInterrupted = false;
    let releasePeer: (() => void) | undefined;
    const peerStarted = new Promise<void>((resolve) => {
      releasePeer = resolve;
    });
    let finishPeer: (() => void) | undefined;
    const peerGate = new Promise<void>((resolve) => {
      finishPeer = resolve;
    });
    const failure = new Error("mutation-1-failed");
    let settled = false;

    const pending = mapWithConcurrency({
      items: [0, 1, 2, 3, 4],
      concurrency: 2,
      mapper: async (item) => {
        started.push(item);
        writeCounts.set(item, (writeCounts.get(item) ?? 0) + 1);
        if (item === 0) {
          releasePeer?.();
          await peerGate;
          completed.push(item);
          return `saved-${item}`;
        }
        if (item === 1) {
          await peerStarted;
          throw failure;
        }
        completed.push(item);
        return `saved-${item}`;
      },
    }).finally(() => {
      settled = true;
    });
    pending.catch(() => undefined);

    await peerStarted;
    await new Promise((resolve) => setTimeout(resolve, 15));

    // Must not reject while item 0 is still writing, and must not start items 2..4.
    expect(settled).toBe(false);
    expect(started).toEqual([0, 1]);
    expect(peerInterrupted).toBe(false);

    finishPeer?.();
    await expect(pending).rejects.toBe(failure);

    expect(settled).toBe(true);
    expect(started).toEqual([0, 1]);
    expect(completed).toEqual([0]);
    expect([...writeCounts.entries()]).toEqual([
      [0, 1],
      [1, 1],
    ]);
  });

  test("keeps the first failure when a draining peer also fails and never interrupts peers", async () => {
    const firstFailure = new Error("first-mutation-failure");
    const secondFailure = new Error("second-mutation-failure");
    const interrupted: number[] = [];
    const started: number[] = [];
    const peerStarted = Deferred.makeUnsafe<void>();
    const releasePeer = Deferred.makeUnsafe<void>();

    const pending = Effect.runPromiseExit(
      mapMutationsWithConcurrencyEffect({
        items: [0, 1, 2],
        concurrency: 2,
        mapper: (item) =>
          Effect.gen(function* () {
            started.push(item);
            if (item === 0) {
              yield* Deferred.succeed(peerStarted, undefined);
              yield* Deferred.await(releasePeer).pipe(
                Effect.onInterrupt(() =>
                  Effect.sync(() => {
                    interrupted.push(item);
                  }),
                ),
              );
              return yield* Effect.fail(secondFailure);
            }
            if (item === 1) {
              yield* Deferred.await(peerStarted);
              return yield* Effect.fail(firstFailure);
            }
            return item;
          }),
      }),
    );

    await Effect.runPromise(Deferred.await(peerStarted));
    await new Promise((resolve) => setTimeout(resolve, 10));
    await Effect.runPromise(Deferred.succeed(releasePeer, undefined));

    const exit = await pending;
    expect(Exit.isFailure(exit)).toBe(true);
    expect(started).toEqual([0, 1]);
    expect(interrupted).toEqual([]);
    if (Exit.isFailure(exit)) {
      const error = await Effect.runPromise(
        Effect.result(Effect.failCause(exit.cause)),
      );
      expect(error).toEqual(Result.fail(firstFailure));
    }
  });
});
