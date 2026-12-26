import { Cause, Effect, Exit } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AuthOperationTimeoutError,
  withAuthTimeoutEffect,
} from "./with-auth-timeout";

const withAuthTimeout = <A>(operation: Promise<A>, description: string) =>
  runBoundaryEffect(
    withAuthTimeoutEffect(
      Effect.tryPromise({ try: () => operation, catch: (error) => error }),
      description,
    ),
  );

describe("withAuthTimeout", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns the value and releases the timer on completion", async () => {
    const deferred = Promise.withResolvers<string>();
    const pending = withAuthTimeout(deferred.promise, "Auth session lookup");
    expect(vi.getTimerCount()).toBe(1);

    deferred.resolve("session-token");
    await expect(pending).resolves.toBe("session-token");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("propagates the original error and releases the timer on failure", async () => {
    const deferred = Promise.withResolvers<string>();
    const pending = withAuthTimeout(deferred.promise, "Auth session lookup");
    const failure = new Error("offline");

    deferred.reject(failure);
    await expect(pending).rejects.toBe(failure);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("rejects with AuthOperationTimeoutError after 10s while keeping the SDK call running", async () => {
    let completedLate = false;
    const sdkCall = Promise.withResolvers<string>();
    const tracked = sdkCall.promise.then((value) => {
      completedLate = true;
      return value;
    });

    const pending = withAuthTimeout(tracked, "Auth state bootstrap");
    const caught = pending.catch((error: unknown) => error);

    await vi.advanceTimersByTimeAsync(9_999);
    expect(vi.getTimerCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(1);
    const error = await caught;
    expect(error).toBeInstanceOf(AuthOperationTimeoutError);
    expect(error).toMatchObject({
      name: "AuthOperationTimeoutError",
      message: "Auth state bootstrap timed out after 10000ms",
    });
    expect(vi.getTimerCount()).toBe(0);
    expect(completedLate).toBe(false);

    sdkCall.resolve("late-session");
    await tracked;
    expect(completedLate).toBe(true);
  });

  it("releases the timer when interrupted via Effect signal", async () => {
    const owner = new AbortController();
    const deferred = Promise.withResolvers<string>();
    const running = Effect.runPromiseExit(
      withAuthTimeoutEffect(
        Effect.tryPromise({
          try: () => deferred.promise,
          catch: (error) => error,
        }),
        "Auth session lookup",
      ),
      { signal: owner.signal },
    );

    expect(vi.getTimerCount()).toBe(1);
    owner.abort();
    const exit = await running;
    expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(
      true,
    );
    expect(vi.getTimerCount()).toBe(0);

    deferred.reject(new Error("late rejection after interrupt"));
    await Promise.resolve();
  });
});
