import { Effect, Exit } from "effect";
import { expect, it, vi } from "vitest";
import { TwitterVideoSummaryAssetService } from "./twitter-video-summary-asset-service";

it("aborts the logo request and releases a response delivered after cleanup", async () => {
  const pending = Promise.withResolvers<Response>();
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockReturnValue(pending.promise);
  const service = new TwitterVideoSummaryAssetService({ fetch });
  const owner = new AbortController();
  const read = Effect.runPromiseExit(service.fetchSvg("about:blank"), {
    signal: owner.signal,
  });
  owner.abort();
  expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);

  const cancel = vi.fn();
  pending.resolve(new Response(new ReadableStream({ cancel })));
  expect(Exit.hasInterrupts(await read)).toBe(true);
  await vi.waitFor(() => expect(cancel).toHaveBeenCalledOnce());
});

it("aborts the logo request while its body still loads", async () => {
  const readBody = vi.fn(() => new Promise<string>(() => undefined));
  const response = Object.assign(new Response(), { text: readBody });
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockReturnValue(Promise.resolve(response));
  const service = new TwitterVideoSummaryAssetService({ fetch });
  const owner = new AbortController();
  const read = Effect.runPromiseExit(service.fetchSvg("about:blank"), {
    signal: owner.signal,
  });
  await vi.waitFor(() => expect(readBody).toHaveBeenCalledOnce());
  owner.abort();
  expect(Exit.hasInterrupts(await read)).toBe(true);
  expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);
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
  await expect(
    Effect.runPromise(service.fetchSvg("about:blank")),
  ).rejects.toThrow("404 Not Found");
  expect(cancel).toHaveBeenCalledOnce();
});
