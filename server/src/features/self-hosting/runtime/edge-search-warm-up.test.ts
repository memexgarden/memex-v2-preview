import { afterEach, expect, it, vi } from "vitest";
import worker from "memex-edge-router/worker";
import { createHostedEdgeEnv } from "../../mcp-server/handlers/test-oauth-linking-harness";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("ends a scheduled search warm-up that takes too long", async () => {
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    init.signal?.throwIfAborted();
    return new Response("{}");
  });
  const report = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const limit = vi
    .spyOn(AbortSignal, "timeout")
    .mockImplementation(() => AbortSignal.abort(new Error("Too slow")));

  await worker.scheduled(null, createHostedEdgeEnv());

  expect(report).toHaveBeenCalledWith(
    JSON.stringify({
      event: "edge_router.search_warm_up_failed",
      error: "Too slow",
    }),
  );
  expect(limit).toHaveBeenCalledWith(120_000);
});
