import { Deferred, Effect, Exit, Fiber } from "effect";
import { afterEach, describe, expect, test, vi } from "vitest";
import { RequestCancelledError } from "../../core/utils/boundary-effect";
import {
  ContentEmbeddingConcurrencyLimiter,
  getContentEmbeddingConcurrency,
  getContentEmbeddingConcurrencyLimiter,
  parseContentEmbeddingConcurrency,
} from "./content-embedding-concurrency";

const LIMITER_SYMBOL = Symbol.for("memex.contentEmbeddingConcurrencyLimiter");

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[LIMITER_SYMBOL];
});

describe("content embedding concurrency configuration", () => {
  test("defaults to 5 and validates positive integers", () => {
    expect(parseContentEmbeddingConcurrency("")).toBe(5);
    expect(parseContentEmbeddingConcurrency("   ")).toBe(5);
    expect(parseContentEmbeddingConcurrency("8")).toBe(8);
    expect(parseContentEmbeddingConcurrency("0")).toEqual({
      invalidValue: "0",
    });
    expect(parseContentEmbeddingConcurrency("-3")).toEqual({
      invalidValue: "-3",
    });
    expect(parseContentEmbeddingConcurrency("2.5")).toEqual({
      invalidValue: "2.5",
    });
    expect(parseContentEmbeddingConcurrency("five")).toEqual({
      invalidValue: "five",
    });

    expect(getContentEmbeddingConcurrency(5)).toBe(5);
    expect(() => getContentEmbeddingConcurrency({ invalidValue: "0" })).toThrow(
      'CONTENT_EMBEDDING_CONCURRENCY must be a positive integer, got "0"',
    );
  });

  test("shares one process-wide limiter per maxConcurrency and replaces on change", () => {
    const first = getContentEmbeddingConcurrencyLimiter(5);
    const second = getContentEmbeddingConcurrencyLimiter(5);
    const resized = getContentEmbeddingConcurrencyLimiter(3);

    expect(first).toBe(second);
    expect(resized).not.toBe(first);
    expect(resized.maxConcurrency).toBe(3);
  });

  test("rejects invalid maxConcurrency values", () => {
    for (const invalid of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => new ContentEmbeddingConcurrencyLimiter(invalid)).toThrow(
        "ContentEmbeddingConcurrencyLimiter maxConcurrency must be a positive integer",
      );
    }
  });
});

describe("ContentEmbeddingConcurrencyLimiter", () => {
  test("bounds concurrency and runs queued work in strict FIFO order", async () => {
    const limiter = new ContentEmbeddingConcurrencyLimiter(2);
    const startOrder: number[] = [];
    let active = 0;
    let maxActive = 0;
    const gates = Array.from({ length: 5 }, () => Deferred.makeUnsafe<void>());

    const tasks = gates.map((gate, index) =>
      limiter.run(async () => {
        startOrder.push(index);
        active += 1;
        maxActive = Math.max(maxActive, active);
        try {
          await Effect.runPromise(Deferred.await(gate));
          return index;
        } finally {
          active -= 1;
        }
      }),
    );

    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(startOrder).toEqual([0, 1]);
    expect(maxActive).toBe(2);

    // Release active slot 1 first; queued task 2 must run before 3 and 4.
    await Effect.runPromise(Deferred.succeed(gates[1], undefined));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(startOrder).toEqual([0, 1, 2]);

    await Effect.runPromise(Deferred.succeed(gates[0], undefined));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(startOrder).toEqual([0, 1, 2, 3]);

    await Effect.runPromise(Deferred.succeed(gates[2], undefined));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(startOrder).toEqual([0, 1, 2, 3, 4]);

    await Effect.runPromise(Deferred.succeed(gates[3], undefined));
    await Effect.runPromise(Deferred.succeed(gates[4], undefined));

    await expect(Promise.all(tasks)).resolves.toEqual([0, 1, 2, 3, 4]);
    expect(maxActive).toBe(2);
    expect(active).toBe(0);
  });

  test("releases permits after async rejections and synchronous throws", async () => {
    const limiter = new ContentEmbeddingConcurrencyLimiter(1);

    await expect(
      limiter.run(async () => {
        throw new Error("async-failure");
      }),
    ).rejects.toThrow("async-failure");

    await expect(
      limiter.run(() => {
        throw new Error("sync-failure");
      }),
    ).rejects.toThrow("sync-failure");

    await expect(limiter.run(async () => "recovered")).resolves.toBe(
      "recovered",
    );
  });

  test("releases permits when an active operation is interrupted", async () => {
    const limiter = new ContentEmbeddingConcurrencyLimiter(1);
    const activeController = new AbortController();
    const started = Deferred.makeUnsafe<void>();
    let observedAbort = false;

    const activeTask = limiter.run(
      (signal) =>
        new Promise<string>((_resolve, reject) => {
          void Effect.runPromise(Deferred.succeed(started, undefined));
          signal.addEventListener(
            "abort",
            () => {
              observedAbort = true;
              reject(signal.reason);
            },
            { once: true },
          );
        }),
      { signal: activeController.signal },
    );

    await Effect.runPromise(Deferred.await(started));
    const queuedTask = limiter.run(async () => "after-active-interrupt");

    activeController.abort();

    await expect(activeTask).rejects.toBeInstanceOf(RequestCancelledError);
    expect(observedAbort).toBe(true);
    await expect(queuedTask).resolves.toBe("after-active-interrupt");
  });

  test("cancels waiters in a saturated queue without running them, leaking listeners, or starving FIFO peers", async () => {
    const limiter = new ContentEmbeddingConcurrencyLimiter(1);
    const executed: string[] = [];
    const holderStarted = Deferred.makeUnsafe<void>();
    const releaseHolder = Deferred.makeUnsafe<void>();

    const holder = limiter.run(async () => {
      executed.push("holder");
      await Effect.runPromise(Deferred.succeed(holderStarted, undefined));
      await Effect.runPromise(Deferred.await(releaseHolder));
      return "holder";
    });
    await Effect.runPromise(Deferred.await(holderStarted));

    // Queue waiter A (will be cancelled via AbortSignal while queued).
    const cancelledController = new AbortController();
    const addSpy = vi.spyOn(cancelledController.signal, "addEventListener");
    const removeSpy = vi.spyOn(
      cancelledController.signal,
      "removeEventListener",
    );

    const cancelledSignalWaiter = limiter.run(
      async () => {
        executed.push("cancelled-signal");
        return "should-not-run";
      },
      { signal: cancelledController.signal },
    );

    // Queue waiter B (will be interrupted via Effect fiber while queued).
    const cancelledFiber = Effect.runFork(
      limiter.withPermit(
        Effect.sync(() => {
          executed.push("cancelled-fiber");
          return "should-not-run";
        }),
      ),
    );

    // Queue waiters C and D (must still run in strict FIFO order).
    const waiterC = limiter.run(async () => {
      executed.push("waiter-c");
      return "c";
    });
    const waiterD = limiter.run(async () => {
      executed.push("waiter-d");
      return "d";
    });

    await new Promise((resolve) => setTimeout(resolve, 10));

    cancelledController.abort();
    await expect(cancelledSignalWaiter).rejects.toBeInstanceOf(
      RequestCancelledError,
    );
    expect(addSpy.mock.calls.length).toBeGreaterThan(0);
    expect(removeSpy.mock.calls.length).toBe(addSpy.mock.calls.length);

    await Effect.runPromise(Fiber.interrupt(cancelledFiber));
    const fiberExit = await Effect.runPromise(Fiber.await(cancelledFiber));
    expect(Exit.isFailure(fiberExit)).toBe(true);

    await Effect.runPromise(Deferred.succeed(releaseHolder, undefined));

    await expect(Promise.all([holder, waiterC, waiterD])).resolves.toEqual([
      "holder",
      "c",
      "d",
    ]);
    expect(executed).toEqual(["holder", "waiter-c", "waiter-d"]);

    // Verify no permit leaked after cancellations.
    await expect(limiter.run(async () => "clean")).resolves.toBe("clean");
  });

  test("rejects an already-aborted signal without queuing or invoking the operation", async () => {
    const limiter = new ContentEmbeddingConcurrencyLimiter(1);
    const controller = new AbortController();
    controller.abort();
    let invoked = false;

    await expect(
      limiter.run(
        async () => {
          invoked = true;
          return "never";
        },
        { signal: controller.signal },
      ),
    ).rejects.toBeInstanceOf(RequestCancelledError);
    expect(invoked).toBe(false);
  });
});
