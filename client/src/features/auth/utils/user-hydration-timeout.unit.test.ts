import { Cause, Effect, Exit } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withUserHydrationTimeoutEffect } from "./user-hydration-timeout";

const withUserHydrationTimeout = <A>(
  operation: Promise<A>,
  description: string,
) =>
  runBoundaryEffect(
    withUserHydrationTimeoutEffect(
      Effect.tryPromise({ try: () => operation, catch: (error) => error }),
      description,
    ),
  );

describe("withUserHydrationTimeout", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns the value and releases the timer on completion", async () => {
    const deferred = Promise.withResolvers<string>();
    const pending = withUserHydrationTimeout(
      deferred.promise,
      "Auth current user hydration",
    );
    expect(vi.getTimerCount()).toBe(1);

    deferred.resolve("user-1");
    await expect(pending).resolves.toBe("user-1");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("propagates the original error and releases the timer on failure", async () => {
    const deferred = Promise.withResolvers<string>();
    const pending = withUserHydrationTimeout(
      deferred.promise,
      "Auth current user hydration",
    );
    const failure = new Error("profile query failed");

    deferred.reject(failure);
    await expect(pending).rejects.toBe(failure);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("keeps a 15s deadline and leaves a shared producer running for later waiters", async () => {
    const sharedProducer = Promise.withResolvers<string>();
    const firstWait = withUserHydrationTimeout(
      sharedProducer.promise,
      "Auth current user hydration",
    ).catch((error: unknown) => error);

    await vi.advanceTimersByTimeAsync(10_000);
    expect(vi.getTimerCount()).toBe(1);

    const secondWait = withUserHydrationTimeout(
      sharedProducer.promise,
      "Auth cached current user hydration",
    );
    expect(vi.getTimerCount()).toBe(2);

    await vi.advanceTimersByTimeAsync(5_000);
    const firstError = await firstWait;
    expect(firstError).toBeInstanceOf(Error);
    expect((firstError as Error).message).toBe(
      "Auth current user hydration timed out after 15000ms",
    );
    expect(vi.getTimerCount()).toBe(1);

    sharedProducer.resolve("hydrated-user");
    await expect(secondWait).resolves.toBe("hydrated-user");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("releases the timer when interrupted while leaving the shared producer active", async () => {
    const owner = new AbortController();
    const sharedProducer = Promise.withResolvers<string>();
    const interrupted = Effect.runPromiseExit(
      withUserHydrationTimeoutEffect(
        Effect.tryPromise({
          try: () => sharedProducer.promise,
          catch: (error) => error,
        }),
        "Auth current user hydration",
      ),
      { signal: owner.signal },
    );

    expect(vi.getTimerCount()).toBe(1);
    owner.abort();
    const exit = await interrupted;
    expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(
      true,
    );
    expect(vi.getTimerCount()).toBe(0);

    sharedProducer.resolve("hydrated-user");
    await expect(sharedProducer.promise).resolves.toBe("hydrated-user");
  });
});
