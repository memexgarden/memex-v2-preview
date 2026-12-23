import { expect, it, vi } from "vitest";
import { TwitterVideoSummaryAssetService } from "./twitter-video-summary-asset-service";

it("aborts the logo request and releases a response delivered after cleanup", async () => {
  const pending = Promise.withResolvers<Response>();
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockReturnValue(pending.promise);
  const service = new TwitterVideoSummaryAssetService({ fetch });
  const owner = new AbortController();
  const read = service.fetchSvg("about:blank", owner.signal);
  owner.abort();
  expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);

  const cancel = vi.fn();
  pending.resolve(new Response(new ReadableStream({ cancel })));
  await expect(read).rejects.toBe(owner.signal.reason);
  expect(cancel).toHaveBeenCalledOnce();
});

it("releases an unsuccessful response and preserves its status", async () => {
  const cancel = vi.fn();
  const response = new Response(new ReadableStream({ cancel }), {
    status: 404,
    statusText: "Not Found",
  });
  const service = new TwitterVideoSummaryAssetService({
    fetch: () => Promise.resolve(response),
  });
  await expect(service.fetchSvg("about:blank")).rejects.toThrow(
    "404 Not Found",
  );
  expect(cancel).toHaveBeenCalledOnce();
});
