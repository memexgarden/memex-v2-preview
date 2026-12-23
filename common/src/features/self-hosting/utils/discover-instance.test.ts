// @vitest-environment node
import { getEventListeners } from "node:events";
import { Cause, Effect, Exit } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildMemexInstanceDiscovery } from "./discovery";
import {
  discoverMemexInstance,
  discoverMemexInstanceEffect,
} from "./discover-instance";

const INSTANCE_ORIGIN = "https://memex.example.com";

function createDiscoveryPayload() {
  return buildMemexInstanceDiscovery({
    instanceId: "00000000-0000-4000-8000-000000000099",
    displayName: "Self-Hosted Memex",
    serverVersion: "1.2.3",
    minExtensionVersion: "1.0.0",
    maxExtensionVersion: null,
    recommendedExtensionVersion: "1.2.3",
    publicOrigin: INSTANCE_ORIGIN,
    publishableKey: "pub_test_key",
    extensionIds: ["jafcdndekgfbdajgmkiogbjackacckdp"],
    capabilities: {
      emailAuth: true,
      crossInstanceCollaboration: false,
    },
  });
}

describe("discoverMemexInstance", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("discovers an instance and releases its timer and caller abort listener", async () => {
    const payload = createDiscoveryPayload();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify(payload), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
      ),
    );
    const caller = new AbortController();

    const discovery = await discoverMemexInstance(INSTANCE_ORIGIN, {
      signal: caller.signal,
    });

    expect(discovery).toEqual(payload);
    expect(vi.getTimerCount()).toBe(0);
    expect(getEventListeners(caller.signal, "abort")).toHaveLength(0);
  });

  it("enforces one 15s deadline across both fetch and JSON body parsing", async () => {
    let observedSignal: AbortSignal | undefined;
    const responseReady = Promise.withResolvers<Response>();
    const jsonPending = Promise.withResolvers<unknown>();
    vi.stubGlobal(
      "fetch",
      vi.fn((_input: unknown, init?: RequestInit) => {
        observedSignal = init?.signal ?? undefined;
        return responseReady.promise;
      }),
    );

    const pending = discoverMemexInstance(INSTANCE_ORIGIN).catch(
      (error: unknown) => error,
    );

    await vi.advanceTimersByTimeAsync(10_000);
    responseReady.resolve({
      ok: true,
      status: 200,
      json: () => jsonPending.promise,
    } as Response);

    await vi.advanceTimersByTimeAsync(4_999);
    expect(observedSignal?.aborted).toBe(false);
    expect(vi.getTimerCount()).toBe(1);

    await vi.advanceTimersByTimeAsync(1);
    const error = await pending;
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(
      "memex.example.com did not answer within 15 seconds",
    );
    expect(observedSignal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("distinguishes caller cancellation from timeout and releases timer and listeners", async () => {
    let observedSignal: AbortSignal | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_input: unknown, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            observedSignal = init?.signal ?? undefined;
            observedSignal?.addEventListener("abort", () =>
              reject(observedSignal?.reason),
            );
          }),
      ),
    );
    const caller = new AbortController();
    const cancelReason = new DOMException("User closed modal", "AbortError");

    const pending = discoverMemexInstance(INSTANCE_ORIGIN, {
      signal: caller.signal,
    }).catch((error: unknown) => error);

    await vi.advanceTimersByTimeAsync(2_000);
    expect(vi.getTimerCount()).toBe(1);
    caller.abort(cancelReason);

    const error = await pending;
    expect(error).toBe(cancelReason);
    expect(observedSignal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    expect(getEventListeners(caller.signal, "abort")).toHaveLength(0);
  });

  it("interrupts discoverMemexInstanceEffect cleanly when aborted by its owner", async () => {
    let observedSignal: AbortSignal | undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_input: unknown, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            observedSignal = init?.signal ?? undefined;
            observedSignal?.addEventListener("abort", () =>
              reject(observedSignal?.reason),
            );
          }),
      ),
    );
    const owner = new AbortController();

    const running = Effect.runPromiseExit(
      discoverMemexInstanceEffect(INSTANCE_ORIGIN, { signal: owner.signal }),
      { signal: owner.signal },
    );
    expect(vi.getTimerCount()).toBe(1);

    owner.abort();
    const exit = await running;
    expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(
      true,
    );
    expect(observedSignal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    expect(getEventListeners(owner.signal, "abort")).toHaveLength(0);
  });

  it("releases the timer on HTTP and network failures without reporting timeout", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("nope", { status: 502 })),
    );
    await expect(discoverMemexInstance(INSTANCE_ORIGIN)).rejects.toThrow(
      "Instance discovery failed with HTTP 502",
    );
    expect(vi.getTimerCount()).toBe(0);

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    await expect(discoverMemexInstance(INSTANCE_ORIGIN)).rejects.toThrow(
      "Could not reach memex.example.com",
    );
    expect(vi.getTimerCount()).toBe(0);
  });
});
