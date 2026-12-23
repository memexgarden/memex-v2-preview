import { getEventListeners } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deleteFailedUrlInboxEntry } from "./failed-url-inbox";
import type { OperationContext } from "./operation-context";

function createDeleteContext(options: {
  userId?: string | null;
  deleteImpl: (params: { id: string; userId: string }) => Promise<void>;
}) {
  const getCurrentUser = vi.fn(async () =>
    options.userId === null ? null : { uid: options.userId ?? "user-1" },
  );
  const deleteEntry = vi.fn(options.deleteImpl);
  const ctx = {
    deps: {
      services: { auth: { getCurrentUser } },
      storage: {
        pageInteractions: { deleteFailedUrlInboxEntry: deleteEntry },
      },
    },
    events: { emitDetached: vi.fn() },
    getCallingTabId: () => undefined,
  } as unknown as OperationContext;
  return { ctx, getCurrentUser, deleteEntry };
}

describe("deleteFailedUrlInboxEntry", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("retries fetch transport errors at 500ms and 1000ms with fixed user and entry id", async () => {
    const calls: Array<{ id: string; userId: string; at: number }> = [];
    const { ctx, getCurrentUser } = createDeleteContext({
      userId: "user-42",
      deleteImpl: async (params) => {
        calls.push({ ...params, at: Date.now() });
        if (calls.length < 3) {
          throw new TypeError("Failed to fetch");
        }
      },
    });
    const input = { id: "entry-7" };
    const start = Date.now();
    const deletion = deleteFailedUrlInboxEntry(ctx, input);
    input.id = "mutated-entry";

    await vi.advanceTimersByTimeAsync(499);
    expect(calls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(999);
    expect(calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    await deletion;

    expect(getCurrentUser).toHaveBeenCalledTimes(1);
    expect(calls).toEqual([
      { id: "entry-7", userId: "user-42", at: start },
      { id: "entry-7", userId: "user-42", at: start + 500 },
      { id: "entry-7", userId: "user-42", at: start + 1_500 },
    ]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("rejects after 2 retries without scheduling another timer", async () => {
    const errors: Error[] = [];
    const { ctx } = createDeleteContext({
      deleteImpl: async () => {
        const error = new TypeError("Failed to fetch");
        errors.push(error);
        throw error;
      },
    });
    const deletion = deleteFailedUrlInboxEntry(ctx, { id: "entry-1" }).catch(
      (error: unknown) => error,
    );

    await vi.advanceTimersByTimeAsync(1_500);
    expect(await deletion).toBe(errors.at(-1));
    expect(errors).toHaveLength(3);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("never retries abort errors or coded database failures", async () => {
    const abortError = new DOMException("Aborted", "AbortError");
    const dbError = Object.assign(new Error("Failed to fetch"), {
      code: "23505",
    });

    for (const failure of [abortError, dbError]) {
      const { ctx, deleteEntry } = createDeleteContext({
        deleteImpl: async () => {
          throw failure;
        },
      });
      await expect(
        deleteFailedUrlInboxEntry(ctx, { id: "entry-1" }),
      ).rejects.toBe(failure);
      expect(deleteEntry).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    }
  });

  it("releases the backoff timer and skips remaining attempts when aborted", async () => {
    const { ctx, deleteEntry } = createDeleteContext({
      deleteImpl: async () => {
        throw new TypeError("Failed to fetch");
      },
    });
    const caller = new AbortController();
    const deletion = deleteFailedUrlInboxEntry(
      ctx,
      { id: "entry-1" },
      { signal: caller.signal },
    ).catch((error: unknown) => error);

    await vi.advanceTimersByTimeAsync(250);
    expect(deleteEntry).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(1);

    caller.abort(new Error("caller cancelled"));
    expect(await deletion).toBe(caller.signal.reason);
    expect(vi.getTimerCount()).toBe(0);
    expect(getEventListeners(caller.signal, "abort")).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(2_000);
    expect(deleteEntry).toHaveBeenCalledTimes(1);
  });
});
