import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { SafeOutboundRequestService } from "../../core/services/safe-outbound-request-service";
import { GoogleBooksService } from "./google-books-service";

type Fetch = (url: URL, init: RequestInit) => Promise<Response>;

const search = (fetch: Fetch, signal?: AbortSignal) =>
  runBoundaryEffect(
    new GoogleBooksService({
      fetch: fetch as typeof globalThis.fetch,
      outbound: {} as never,
      requestTimeoutMs: 1_000,
    }).searchOpenLibrary({ query: { q: "isbn:1" }, limit: 10 }),
    { signal },
  );

it("gives the books of an answer and the status of a refusal", async () => {
  expect(
    await search(async () => Response.json({ docs: [{ key: "1" }] })),
  ).toEqual([{ key: "1" }]);
  expect(await search(async () => Response.json({}))).toEqual([]);
  await expect(
    search(async () => new Response("", { status: 503 })),
  ).rejects.toThrow("OpenLibrary request failed with status 503");
});

it("stops an answer that does not end", async () => {
  vi.useFakeTimers();
  try {
    let request: AbortSignal | null | undefined;
    const result = search(async (_url, { signal }) => {
      request = signal;
      return new Response(
        new ReadableStream({
          start: (body) =>
            signal?.addEventListener("abort", () => body.error(signal.reason)),
        }),
      );
    });
    const expected = expect(result).rejects.toThrow(
      "This operation was aborted",
    );
    await vi.advanceTimersByTimeAsync(1_000);
    await expected;
    expect(request?.aborted).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

it("ends the request with the signal of its caller", async () => {
  const stop = new AbortController();
  let request: AbortSignal | null | undefined;
  const result = search(async (_url, { signal }) => {
    request = signal;
    stop.abort();
    return new Promise(() => {});
  }, stop.signal);

  await expect(result).rejects.toThrow("Request cancelled");

  expect(request?.aborted).toBe(true);
});

it("stops a cover that does not end", async () => {
  const service = new GoogleBooksService({
    fetch: globalThis.fetch,
    outbound: new SafeOutboundRequestService(
      async (_url, init) =>
        new Response(
          new ReadableStream({
            start: (body) =>
              init?.signal?.addEventListener("abort", () =>
                body.error(init.signal?.reason),
              ),
          }),
          { headers: { "content-type": "image/jpeg" } },
        ),
      async () => ["93.184.215.14"],
    ),
    requestTimeoutMs: 50,
  });

  await expect(
    Effect.runPromise(
      service.fetchBookCover("https://covers.openlibrary.org/b/id/1.jpg"),
    ),
  ).rejects.toThrow();
}, 5_000);
