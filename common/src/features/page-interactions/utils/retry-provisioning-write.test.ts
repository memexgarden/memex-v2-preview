import { Cause, Effect, Exit } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { retryProvisioningWrite } from "./retry-provisioning-write";

// Constraint names come from the user_profiles and user_tags foreign keys
// in 20261217120000_baseline.sql.
describe("library write retries during user provisioning", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("waits 200 ms after a provisioning failure and stops on success", async () => {
    const attempts: number[] = [];
    const write = retryProvisioningWrite(async () => {
      attempts.push(Date.now());
      if (attempts.length === 1) throw new Error("user_profiles_id_fkey");
      return Date.now();
    });
    expect(attempts).toHaveLength(0);
    const result = Effect.runPromise(write);
    await vi.advanceTimersByTimeAsync(199);
    expect(attempts).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await result).toBe(attempts[0] + 200);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("returns the last error after 50 attempts without an extra wait", async () => {
    const failures: Error[] = [];
    const result = Effect.runPromise(
      retryProvisioningWrite(async () => {
        const failure = new Error("user_tags_user_id_fkey");
        failures.push(failure);
        throw failure;
      }),
    ).catch((error) => error);
    await vi.advanceTimersByTimeAsync(49 * 200);
    expect(failures).toHaveLength(50);
    expect(await result).toBe(failures.at(-1));
    expect(vi.getTimerCount()).toBe(0);
  });

  it("leaves conflicts and unrelated errors to the caller", async () => {
    const conflict = new Error("user_profiles_id_fkey");
    for (const error of [conflict, new TypeError()]) {
      const result = Effect.runPromise(
        retryProvisioningWrite(
          () => Promise.reject(error),
          (failure) => failure === conflict,
        ),
      );
      await expect(result).rejects.toBe(error);
      expect(vi.getTimerCount()).toBe(0);
    }
  });

  it("releases the delay on interruption without starting another attempt", async () => {
    let attempts = 0;
    const owner = new AbortController();
    const result = Effect.runPromiseExit(
      retryProvisioningWrite(async () => {
        attempts++;
        throw new Error("user_profiles_id_fkey");
      }),
      { signal: owner.signal },
    );
    await vi.advanceTimersByTimeAsync(100);
    expect(vi.getTimerCount()).toBe(1);
    owner.abort();
    const exit = await result;
    expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(
      true,
    );
    expect(vi.getTimerCount()).toBe(0);
    expect(attempts).toBe(1);
  });
});
