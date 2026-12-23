import { readFileSync } from "node:fs";
import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import { PdfSourceService } from "./pdf-source-service";

const source = "https://arxiv.org/pdf/2406.00693v2";
function pdfSource(
  fetch: typeof globalThis.fetch,
  functionsUrl = "https://functions.example.test",
) {
  return new PdfSourceService({
    fetch,
    functionsUrl,
    apiUrl: "https://api.example.test",
  });
}

describe("PDF source reads", () => {
  it("loads the recorded PDF through the proxy only when the read starts", async () => {
    const bytes = readFileSync(
      "../server/src/features/page-interactions/testing/pdf-fixtures/2406.00693v2/source.pdf",
    );
    const fetch = vi.fn(
      async (_url: RequestInfo | URL) => new Response(new Uint8Array(bytes)),
    );
    const read = pdfSource(fetch).fetchPdfSource(source);
    expect(fetch).not.toHaveBeenCalled();
    const result = await Effect.runPromise(read);
    expect(Buffer.from(result).equals(bytes)).toBe(true);
    expect(
      new URL(String(fetch.mock.calls[0][0])).searchParams.get("url"),
    ).toBe(source);
  });

  it("aborts the transport on close and releases a late response", async () => {
    const pending = Promise.withResolvers<Response>();
    const cancel = vi.fn();
    const late = new Response(new ReadableStream({ cancel }));
    const owner = new AbortController();
    const fetch = vi.fn(
      (_input: RequestInfo | URL, _init?: RequestInit) => pending.promise,
    );
    const request = Effect.runPromise(
      pdfSource(fetch).fetchPdfSource(source, owner.signal),
      { signal: owner.signal },
    );
    owner.abort();
    await expect(request).rejects.toThrow();
    expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);
    pending.resolve(late);
    await vi.waitFor(() => expect(cancel).toHaveBeenCalledOnce());
  });

  it("fails normally when the functions address is not a URL", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const failure = await Effect.runPromise(
      Effect.flip(pdfSource(fetch, "not a url").fetchPdfSource(source)),
    );
    expect(failure).toBeInstanceOf(TypeError);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("releases the response body on an HTTP failure", async () => {
    const cancel = vi.fn();
    const service = pdfSource(
      async () =>
        new Response(new ReadableStream({ cancel }), {
          status: 404,
          statusText: "Not Found",
        }),
    );
    await expect(
      Effect.runPromise(service.fetchPdfSource(source)),
    ).rejects.toThrow("Failed to fetch PDF source: 404 Not Found");
    expect(cancel).toHaveBeenCalledOnce();
  });
});
