import type { Effect } from "effect";
import { expect, it, vi } from "vitest";
import { backendLogger } from "../../core/live/backend-logger";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { OutboundRequestBlockedError } from "../../core/utils/outbound-request-safety";
import { FetchPageInteractionsService } from "./fetch-page-interactions-service";

it("reports an outbound header timeout as a PDF gateway timeout", async () => {
  const service = new FetchPageInteractionsService({
    fetch,
    logger: backendLogger,
    firecrawl: { apiKey: "", baseUrl: "", maxConcurrency: 1 },
    fetchOutboundResponse: async () => {
      throw new DOMException("Deadline expired", "TimeoutError");
    },
  });
  await expect(
    runBoundaryEffect(
      service.fetchPdfSource({
        url: "https://example.com/document.pdf",
        rangeHeader: null,
        timeoutMs: 100,
        maxResponseBytes: 1024,
      }),
    ),
  ).rejects.toMatchObject({ status: 504 });
});

it("keeps the Firecrawl limit when a scrape starts as a place becomes free", async () => {
  let running = 0;
  let mostRunning = 0;
  const started: Array<() => void> = [];
  const service = new FetchPageInteractionsService({
    fetch: () => {
      running += 1;
      mostRunning = Math.max(mostRunning, running);
      return new Promise<Response>((resolve) => {
        started.push(() => {
          running -= 1;
          resolve(new Response(null, { status: 400 }));
        });
      });
    },
    logger: backendLogger,
    firecrawl: { apiKey: "key", baseUrl: "https://f.test", maxConcurrency: 1 },
    fetchOutboundResponse: async () => new Response(),
  });
  const scrapes: Promise<unknown>[] = [];
  const scrape = () => {
    scrapes.push(
      runBoundaryEffect(
        service.fetchFirecrawlWebContentEffect("https://example.com/"),
      ).catch((error: unknown) => error),
    );
  };

  scrape();
  scrape();
  await vi.waitFor(() => expect(started).toHaveLength(1));
  started[0]!();
  for (let step = 0; step < 30; step += 1) {
    await Promise.resolve();
    scrape();
  }
  for (let next = 1; next < scrapes.length; next += 1) {
    await vi.waitFor(() => expect(started.length).toBeGreaterThan(next), {
      interval: 1,
    });
    started[next]!();
  }
  await Promise.all(scrapes);

  expect(mostRunning).toBe(1);
});

it("holds a Firecrawl place during the wait that the provider asks for", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const statuses = [429, 400, 400];
    const calls: number[] = [];
    const service = new FetchPageInteractionsService({
      fetch: async () => {
        const status = statuses[calls.length]!;
        calls.push(status);
        return new Response(null, { status, headers: { "retry-after": "7" } });
      },
      logger: { ...backendLogger, warn: () => undefined },
      firecrawl: {
        apiKey: "key",
        baseUrl: "https://f.test",
        maxConcurrency: 1,
      },
      fetchOutboundResponse: async () => new Response(),
    });
    const scrape = () =>
      runBoundaryEffect(
        service.fetchFirecrawlWebContentEffect("https://example.com/"),
      ).catch((error: { status?: number }) => error.status);
    const settle = () => new Promise((resolve) => setImmediate(resolve));

    const first = scrape();
    const second = scrape();
    await settle();
    vi.advanceTimersByTime(6_999);
    await settle();
    expect(calls).toEqual([429]);
    vi.advanceTimersByTime(1);

    expect(await Promise.all([first, second])).toEqual([400, 400]);
    expect(calls).toEqual([429, 400, 400]);
  } finally {
    vi.useRealTimers();
  }
});

it("sends no refused destination to Firecrawl", async () => {
  const scrape = vi.fn(async () => new Response());
  const service = new FetchPageInteractionsService({
    fetch: scrape,
    logger: backendLogger,
    firecrawl: { apiKey: "key", baseUrl: "https://f.test", maxConcurrency: 1 },
    fetchOutboundResponse: async () => {
      throw new OutboundRequestBlockedError();
    },
  });

  await expect(
    runBoundaryEffect(
      service.fetchFirecrawlWebContentEffect("https://example.com/"),
    ),
  ).rejects.toThrow("Blocked outbound destination");
  expect(scrape).not.toHaveBeenCalled();
});

type FetchOutbound = ConstructorParameters<
  typeof FetchPageInteractionsService
>[0]["fetchOutboundResponse"];

const createService = (fetchOutboundResponse: FetchOutbound) =>
  new FetchPageInteractionsService({
    fetch,
    logger: { ...backendLogger, warn: () => undefined },
    firecrawl: { apiKey: "", baseUrl: "", maxConcurrency: 1 },
    fetchOutboundResponse,
  });
const page = {
  url: "https://example.com/",
  headers: {},
  timeoutMs: 1_000,
};

it.each<
  [
    string,
    (service: FetchPageInteractionsService) => Effect.Effect<unknown, unknown>,
  ]
>([
  ["page download", (service) => service.fetchPublicUrlResponse(page)],
  ["redirect", (service) => service.fetchRedirectResponse(page.url)],
  ["feed request", (service) => service.fetchFeedCandidate(page.url, "GET")],
])("ends a %s when its caller stops", async (_name, request) => {
  const stop = new AbortController();
  const signals: AbortSignal[] = [];
  const service = createService((_url, { signal }) => {
    signals.push(signal!);
    return new Promise((_resolve, reject) => {
      signal!.addEventListener("abort", () => reject(signal!.reason));
    });
  });

  const result = runBoundaryEffect(request(service), { signal: stop.signal });
  await vi.waitFor(() => expect(signals).toHaveLength(1));
  stop.abort();

  await expect(result).rejects.toThrow("Request cancelled");
  expect(signals.map(({ aborted }) => aborted)).toEqual([true]);
});

it("does not download a page again when its caller stops during the wait", async () => {
  const stop = new AbortController();
  const download = vi.fn(async () => new Response(null, { status: 503 }));

  const result = runBoundaryEffect(
    createService(download).fetchPublicUrlResponse(page),
    { signal: stop.signal },
  );
  await vi.waitFor(() => expect(download).toHaveBeenCalledTimes(1));
  await new Promise((resolve) => setTimeout(resolve, 20));
  stop.abort();

  await expect(result).rejects.toThrow("Request cancelled");
  await new Promise((resolve) => setTimeout(resolve, 400));
  expect(download).toHaveBeenCalledTimes(1);
});

it("downloads a page a second time after a retryable answer", async () => {
  const answers = [new Response(null, { status: 503 }), new Response("page")];
  const { response, bytes } = await runBoundaryEffect(
    createService(async () => answers.shift()!).fetchPublicUrlResponse(page),
  );

  expect(response.status).toBe(200);
  expect(new TextDecoder().decode(bytes)).toBe("page");
  expect(answers).toEqual([]);
});
