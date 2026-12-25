import { afterEach, expect, it, vi } from "vitest";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { RevenueCatService } from "./revenue-cat-service";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const answer = async (_url: string, init: RequestInit) => {
  init.signal?.throwIfAborted();
  return Response.json({ subscriber: {} });
};

it("ends a customer lookup that takes too long", async () => {
  vi.stubGlobal("fetch", answer);
  const service = new RevenueCatService({ apiKey: "key" });
  await expect(
    runBoundaryEffect(service.getCustomerState("user-1")),
  ).resolves.toMatchObject({ hasActiveMobileEntitlement: false });

  const limit = vi
    .spyOn(AbortSignal, "timeout")
    .mockImplementation(() => AbortSignal.abort(new Error("Too slow")));
  await expect(
    runBoundaryEffect(service.getCustomerState("user-1")),
  ).rejects.toThrow("Too slow");
  expect(limit).toHaveBeenCalledWith(15_000);
});

it("stops a customer lookup with its caller", async () => {
  let signal: AbortSignal | null | undefined;
  vi.stubGlobal("fetch", (_url: string, init: RequestInit) => {
    signal = init.signal;
    return new Promise(() => undefined);
  });
  const caller = new AbortController();
  const lookup = runBoundaryEffect(
    new RevenueCatService({ apiKey: "key" }).getCustomerState("user-1"),
    { signal: caller.signal },
  );
  await vi.waitUntil(() => signal);
  caller.abort();
  await expect(lookup).rejects.toThrow("Request cancelled");
  expect(signal?.aborted).toBe(true);
});
