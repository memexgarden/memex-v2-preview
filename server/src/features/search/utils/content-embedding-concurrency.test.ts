import { Effect, Fiber } from "effect";
import { afterEach, describe, expect, test } from "vitest";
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
  /** Work that takes a permit, records its start and ends on demand. */
  function setUp(maxConcurrency: number) {
    const limiter = new ContentEmbeddingConcurrencyLimiter(maxConcurrency);
    const started: string[] = [];
    const start = (name: string) => {
      const gate = Promise.withResolvers<void>();
      const fiber = Effect.runFork(
        limiter.withPermit(
          Effect.uninterruptible(
            Effect.suspend(() => {
              started.push(name);
              return Effect.tryPromise(() => gate.promise);
            }),
          ),
        ),
      );
      return { fiber, end: gate.resolve, fail: gate.reject };
    };
    return { started, start };
  }
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

  test("bounds the work and starts waiting work in order", async () => {
    const { started, start } = setUp(2);
    const [first, second, ...others] = ["a", "b", "c", "d"].map(start);

    await settle();
    expect(started).toEqual(["a", "b"]);
    second!.end();
    await settle();
    expect(started).toEqual(["a", "b", "c"]);
    first!.end();
    await settle();
    expect(started).toEqual(["a", "b", "c", "d"]);
    for (const work of others) work.end();
  });

  test("frees the place of failed work", async () => {
    const { started, start } = setUp(1);
    const failing = start("failing");
    start("next").end();

    failing.fail(new Error("The provider is down"));
    await settle();

    expect(started).toEqual(["failing", "next"]);
  });

  test("a stopped waiter leaves the queue and holds up no other", async () => {
    const { started, start } = setUp(1);
    const running = start("running");
    const waiter = start("stopped waiter");
    start("next").end();

    await settle();
    await Effect.runPromise(Fiber.interrupt(waiter.fiber));
    running.end();
    await settle();

    expect(started).toEqual(["running", "next"]);
  });

  test("stopped work that still runs keeps its place until it ends", async () => {
    const { started, start } = setUp(1);
    const running = start("running");
    start("next").end();

    await settle();
    const stop = Effect.runPromise(Fiber.interrupt(running.fiber));
    await settle();
    expect(started).toEqual(["running"]);
    running.end();
    await stop;
    await settle();

    expect(started).toEqual(["running", "next"]);
  });
});
