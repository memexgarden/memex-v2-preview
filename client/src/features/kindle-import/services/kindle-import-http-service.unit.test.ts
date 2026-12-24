import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import { KindleImportHttpService } from "./kindle-import-http-service";

it("ends the request of a page whose body does not load in time", async () => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  let request: AbortSignal | null | undefined;
  const service = new KindleImportHttpService({
    fetch: async (_url, init) => {
      request = init?.signal;
      return new Response(new ReadableStream());
    },
  });

  const page = expect(
    Effect.runPromise(service.fetchNotebookPage("amazon.com")),
  ).rejects.toMatchObject({ name: "AbortError" });
  await vi.advanceTimersByTimeAsync(14_999);
  expect(request?.aborted).toBe(false);
  await vi.advanceTimersByTimeAsync(1);

  await page;
  expect(request?.aborted).toBe(true);
});
