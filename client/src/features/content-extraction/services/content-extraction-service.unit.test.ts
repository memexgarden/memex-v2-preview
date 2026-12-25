// @vitest-environment happy-dom
import { Effect } from "effect";
import { afterEach, expect, it, vi } from "vitest";
import { ContentExtractionService } from "./content-extraction-service";

afterEach(() => void vi.unstubAllGlobals());

it("cancels the image request of a stopped caller", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(() => new Promise(() => {}));
  vi.stubGlobal("fetch", fetch);
  const service = new ContentExtractionService({ document } as never);
  const owner = new AbortController();
  const stopped = expect(
    Effect.runPromise(service.fetchImage("https://memex.garden/image.png"), {
      signal: owner.signal,
    }),
  ).rejects.toThrow();
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  owner.abort();
  await stopped;
  expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);
});
