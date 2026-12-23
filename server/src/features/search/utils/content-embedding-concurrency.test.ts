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

  test("holds the permit until an uncancellable active promise settles after caller abort without unhandled rejections", async () => {
    const limiter = new ContentEmbeddingConcurrencyLimiter(1);
    const activeController = new AbortController();
    const started: string[] = [];
    const unhandledRejections: unknown[] = [];
    const onUnhandledRejection = (reason: unknown) => {
      unhandledRejections.push(reason);
    };
    process.on("unhandledRejection", onUnhandledRejection);

    let active = 0;
    let maxActive = 0;
    let settleFirst: ((mode: "resolve" | "reject") => void) | undefined;
    const firstStarted = Deferred.makeUnsafe<void>();

    try {
      const firstTask = limiter.run(
        // Intentionally ignore signal to model an uncancellable SDK call.
        () =>
          new Promise<string>((resolve, reject) => {
            started.push("first");
            active += 1;
            maxActive = Math.max(maxActive, active);
            void Effect.runPromise(Deferred.succeed(firstStarted, undefined));
            settleFirst = (mode) => {
              active -= 1;
              if (mode === "reject") {
                reject(new Error("late-provider-failure"));
              } else {
                resolve("late-result");
              }
            };
          }),
        { signal: activeController.signal },
      );

      await Effect.runPromise(Deferred.await(firstStarted));

      const secondTask = limiter.run(async () => {
        started.push("second");
        active += 1;
        maxActive = Math.max(maxActive, active);
        try {
          return "second-done";
        } finally {
          active -= 1;
        }
      });

      activeController.abort();

      // Caller returns promptly even though the uncancellable producer is still running.
      await expect(firstTask).rejects.toBeInstanceOf(RequestCancelledError);

      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(started).toEqual(["first"]);
      expect(active).toBe(1);
      expect(maxActive).toBe(1);

      // Late rejection releases the permit without leaking an unhandledRejection.
      settleFirst?.("reject");

      await expect(secondTask).resolves.toBe("second-done");
      expect(started).toEqual(["first", "second"]);
      expect(maxActive).toBe(1);
      expect(active).toBe(0);

      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(unhandledRejections).toEqual([]);

      // Verify late resolution also holds the permit until settlement.
      const thirdController = new AbortController();
      const thirdStarted = Deferred.makeUnsafe<void>();
      let resolveThird: (() => void) | undefined;

      const thirdTask = limiter.run(
        () =>
          new Promise<string>((resolve) => {
            started.push("third");
            active += 1;
            maxActive = Math.max(maxActive, active);
            void Effect.runPromise(Deferred.succeed(thirdStarted, undefined));
            resolveThird = () => {
              active -= 1;
              resolve("third-late");
            };
          }),
        { signal: thirdController.signal },
      );

      await Effect.runPromise(Deferred.await(thirdStarted));

      const fourthTask = limiter.run(async () => {
        started.push("fourth");
        active += 1;
        maxActive = Math.max(maxActive, active);
        try {
          return "fourth-done";
        } finally {
          active -= 1;
        }
      });

      thirdController.abort();
      await expect(thirdTask).rejects.toBeInstanceOf(RequestCancelledError);

      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(started).toEqual(["first", "second", "third"]);
      expect(active).toBe(1);
      expect(maxActive).toBe(1);

      resolveThird?.();
      await expect(fourthTask).resolves.toBe("fourth-done");
      expect(started).toEqual(["first", "second", "third", "fourth"]);
      expect(maxActive).toBe(1);
      expect(active).toBe(0);
    } finally {
      process.off("unhandledRejection", onUnhandledRejection);
    }
  });

  test("aborts a cooperative active operation cleanly and holds the permit until its cleanup settles", async () => {
    const limiter = new ContentEmbeddingConcurrencyLimiter(1);
    const controller = new AbortController();
    const started = Deferred.makeUnsafe<void>();
    const finishCleanup = Deferred.makeUnsafe<void>();
    let observedAbort = false;
    let active = 0;
    let maxActive = 0;
    const events: string[] = [];

    const firstTask = limiter.run(
      (signal) =>
        new Promise<string>((_resolve, reject) => {
          active += 1;
          maxActive = Math.max(maxActive, active);
          events.push("first-start");
          void Effect.runPromise(Deferred.succeed(started, undefined));
          signal.addEventListener(
            "abort",
            () => {
              observedAbort = true;
              events.push("first-abort-observed");
              void Effect.runPromise(Deferred.await(finishCleanup)).then(() => {
                active -= 1;
                events.push("first-settled");
                reject(signal.reason);
              });
            },
            { once: true },
          );
        }),
      { signal: controller.signal },
    );

    await Effect.runPromise(Deferred.await(started));

    const secondTask = limiter.run(async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      events.push("second-start");
      try {
        return "second-ok";
      } finally {
        active -= 1;
      }
    });

    controller.abort();
    await expect(firstTask).rejects.toBeInstanceOf(RequestCancelledError);
    expect(observedAbort).toBe(true);

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(events).toEqual(["first-start", "first-abort-observed"]);
    expect(maxActive).toBe(1);

    await Effect.runPromise(Deferred.succeed(finishCleanup, undefined));
    await expect(secondTask).resolves.toBe("second-ok");
    expect(events).toEqual([
      "first-start",
      "first-abort-observed",
      "first-settled",
      "second-start",
    ]);
    expect(maxActive).toBe(1);
    expect(active).toBe(0);
  });

  test("removes a queued waiter immediately on abort without blocking on the active holder or holding a permit", async () => {
    const limiter = new ContentEmbeddingConcurrencyLimiter(1);
    const holderStarted = Deferred.makeUnsafe<void>();
    const releaseHolder = Deferred.makeUnsafe<void>();
    const waiterController = new AbortController();
    let waiterInvoked = false;
    let active = 0;
    let maxActive = 0;

    const holder = limiter.run(async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await Effect.runPromise(Deferred.succeed(holderStarted, undefined));
      try {
        await Effect.runPromise(Deferred.await(releaseHolder));
        return "holder-done";
      } finally {
        active -= 1;
      }
    });

    await Effect.runPromise(Deferred.await(holderStarted));

    const queuedWaiter = limiter.run(
      async () => {
        waiterInvoked = true;
        return "never";
      },
      { signal: waiterController.signal },
    );

    const trailingTask = limiter.run(async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      try {
        return "trailing-done";
      } finally {
        active -= 1;
      }
    });

    // Abort while holder is still blocked; queued waiter must reject immediately.
    waiterController.abort();
    await expect(queuedWaiter).rejects.toBeInstanceOf(RequestCancelledError);
    expect(waiterInvoked).toBe(false);
    expect(active).toBe(1);

    await Effect.runPromise(Deferred.succeed(releaseHolder, undefined));
    await expect(Promise.all([holder, trailingTask])).resolves.toEqual([
      "holder-done",
      "trailing-done",
    ]);
    expect(waiterInvoked).toBe(false);
    expect(maxActive).toBe(1);
    expect(active).toBe(0);
  });

  test("preserves strict FIFO ordering across overlapping concurrent submissions", async () => {
    const limiter = new ContentEmbeddingConcurrencyLimiter(1);
    const startOrder: number[] = [];
    const gates = Array.from({ length: 6 }, () => Deferred.makeUnsafe<void>());

    const tasks = gates.map((gate, index) =>
      limiter.run(async () => {
        startOrder.push(index);
        await Effect.runPromise(Deferred.await(gate));
        return index;
      }),
    );

    for (let index = 0; index < gates.length; index += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(startOrder).toEqual(
        Array.from({ length: index + 1 }, (_, i) => i),
      );
      await Effect.runPromise(Deferred.succeed(gates[index], undefined));
    }

    await expect(Promise.all(tasks)).resolves.toEqual([0, 1, 2, 3, 4, 5]);
  });

  test("runEffect holds the permit across fiber interruption of an uncancellable promise", async () => {
    const limiter = new ContentEmbeddingConcurrencyLimiter(1);
    const started: string[] = [];
    const unhandledRejections: unknown[] = [];
    const onUnhandledRejection = (reason: unknown) => {
      unhandledRejections.push(reason);
    };
    process.on("unhandledRejection", onUnhandledRejection);

    let active = 0;
    let maxActive = 0;
    let rejectFirst: ((error: Error) => void) | undefined;
    const firstStarted = Deferred.makeUnsafe<void>();

    try {
      const firstFiber = Effect.runFork(
        limiter.runEffect(
          () =>
            new Promise<string>((_resolve, reject) => {
              started.push("effect-first");
              active += 1;
              maxActive = Math.max(maxActive, active);
              void Effect.runPromise(Deferred.succeed(firstStarted, undefined));
              rejectFirst = (error) => {
                active -= 1;
                reject(error);
              };
            }),
        ),
      );

      await Effect.runPromise(Deferred.await(firstStarted));

      const secondTask = limiter.run(async () => {
        started.push("second");
        active += 1;
        maxActive = Math.max(maxActive, active);
        try {
          return "after-effect-settle";
        } finally {
          active -= 1;
        }
      });

      await Effect.runPromise(Fiber.interrupt(firstFiber));
      const firstExit = await Effect.runPromise(Fiber.await(firstFiber));
      expect(Exit.isFailure(firstExit)).toBe(true);

      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(started).toEqual(["effect-first"]);
      expect(active).toBe(1);
      expect(maxActive).toBe(1);

      rejectFirst?.(new Error("late-effect-failure"));

      await expect(secondTask).resolves.toBe("after-effect-settle");
      expect(started).toEqual(["effect-first", "second"]);
      expect(maxActive).toBe(1);
      expect(active).toBe(0);

      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(unhandledRejections).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandledRejection);
    }
  });
});
