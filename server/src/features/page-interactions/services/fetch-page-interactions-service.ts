import { Effect, Semaphore } from "effect";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { WebFetchFailedError, type FetchedPublicUrlContent } from "../types";
import { parseFirecrawlResponse } from "../utils/firecrawl-response";
import {
  getTransportFailureReason,
  getWebFetchTransportFailure,
} from "../utils/public-url-transport-failure";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import {
  OutboundRequestBlockedError,
  OutboundResponseTooLargeError,
  type OutboundRequestOptions,
} from "../../core/utils/outbound-request-safety";

import { PdfSourceFetchError } from "../utils/pdf-source-fetch-error";
const PUBLIC_URL_MAX_RESPONSE_BYTES = 150 * 1024 * 1024;
const FEED_CANDIDATE_MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
const FEED_CANDIDATE_TIMEOUT_MS = 15_000;
const PDF_SOURCE_BODY_TIMEOUT_MS = 5 * 60 * 1000;
const REDIRECT_RESOLUTION_TIMEOUT_MS = 15_000;

const FIRECRAWL_SCRAPE_TIMEOUT_MS = 60_000;

const WEB_FETCH_MAX_ATTEMPTS = 2;
const WEB_FETCH_RETRY_DELAY_MS = 300;
const RETRYABLE_WEB_FETCH_STATUSES = new Set([
  408, 425, 429, 500, 502, 503, 504,
]);

async function waitBeforeWebFetchRetry(attempt: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, WEB_FETCH_RETRY_DELAY_MS * attempt);
  });
}

const FIRECRAWL_MAX_ATTEMPTS = 5;
const FIRECRAWL_RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);

// All service instances of the process share one Firecrawl account.
let firecrawlScrapeSlots:
  { maxConcurrency: number; semaphore: Semaphore.Semaphore } | undefined;

function getFirecrawlScrapeSlots(maxConcurrency: number): Semaphore.Semaphore {
  if (firecrawlScrapeSlots?.maxConcurrency !== maxConcurrency) {
    firecrawlScrapeSlots = {
      maxConcurrency,
      semaphore: Semaphore.makeUnsafe(maxConcurrency),
    };
  }
  return firecrawlScrapeSlots.semaphore;
}

function retryDelayMs(response: Response, attempt: number): number {
  const retryAfter = response.headers.get("retry-after")?.trim();
  if (retryAfter) {
    const retryAfterSeconds = Number(retryAfter);
    if (Number.isFinite(retryAfterSeconds) && retryAfterSeconds >= 0) {
      return retryAfterSeconds * 1_000;
    }

    const retryAt = Date.parse(retryAfter);
    if (Number.isFinite(retryAt)) {
      return Math.max(0, retryAt - Date.now());
    }
  }
  return Math.min(1_000 * 2 ** attempt, 30_000) + Math.random() * 500;
}

async function discardResponseBody(response: Response): Promise<void> {
  try {
    await response.arrayBuffer();
  } catch {
    // The retry/failure path below owns reporting the Firecrawl response.
  }
}

import type { FetchPageInteractionsServiceInterface } from "./types";

export class FetchPageInteractionsService implements FetchPageInteractionsServiceInterface {
  constructor(
    private readonly deps: {
      fetch: typeof globalThis.fetch;
      logger: LoggerServiceInterface;
      firecrawl: {
        apiKey: string;
        baseUrl: string;
        maxConcurrency: number;
      };
      fetchOutboundResponse: (
        url: string,
        options: OutboundRequestOptions,
      ) => Promise<Response>;
    },
  ) {}

  fetchPdfSource(params: {
    url: string;
    rangeHeader: string | null;
    timeoutMs: number;
    maxResponseBytes: number;
    signal?: AbortSignal;
  }): Promise<Response> {
    return runBoundaryEffect(
      Effect.tryPromise({
        try: (signal) => {
          const headers = new Headers({
            Accept: "application/pdf,application/octet-stream;q=0.9,*/*;q=0.8",
          });
          if (params.rangeHeader) headers.set("Range", params.rangeHeader);

          return this.deps.fetchOutboundResponse(params.url, {
            allowedProtocols: ["http:", "https:"],
            headers,
            signal,
            headersTimeoutMs: params.timeoutMs,
            maxResponseBytes: params.maxResponseBytes,
            timeoutMs: PDF_SOURCE_BODY_TIMEOUT_MS,
          });
        },
        catch: (error) => {
          if (error instanceof OutboundRequestBlockedError) {
            return new PdfSourceFetchError(400, "Blocked PDF source URL");
          }
          if (error instanceof OutboundResponseTooLargeError) {
            return new PdfSourceFetchError(
              413,
              "PDF source is too large to proxy",
            );
          }
          if (
            error instanceof Error &&
            (error.name === "AbortError" || error.name === "TimeoutError")
          ) {
            return new PdfSourceFetchError(
              504,
              "Timed out fetching PDF source",
            );
          }
          return new PdfSourceFetchError(502, "Failed to fetch PDF source");
        },
      }),
      { signal: params.signal },
    );
  }

  async fetchPublicUrlResponse(params: {
    url: string;
    headers: Record<string, string>;
    timeoutMs: number;
    ignoreConfiguredPrivateHosts?: boolean;
  }): Promise<{ response: Response; bytes: Uint8Array }> {
    for (let attempt = 1; attempt <= WEB_FETCH_MAX_ATTEMPTS; attempt += 1) {
      try {
        const result = await this.fetchPublicUrlResponseOnce(params);
        if (
          !result.response.ok &&
          RETRYABLE_WEB_FETCH_STATUSES.has(result.response.status) &&
          attempt < WEB_FETCH_MAX_ATTEMPTS
        ) {
          this.deps.logger.warn(
            "[page-interactions] retrying public webpage fetch after retryable response",
            {
              attempt,
              maxAttempts: WEB_FETCH_MAX_ATTEMPTS,
              status: result.response.status,
            },
          );
          await waitBeforeWebFetchRetry(attempt);
          continue;
        }
        return result;
      } catch (error) {
        if (error instanceof WebFetchFailedError) throw error;

        const failure = getWebFetchTransportFailure(error);
        if (failure.retryable && attempt < WEB_FETCH_MAX_ATTEMPTS) {
          this.deps.logger.warn(
            "[page-interactions] retrying public webpage fetch after transport failure",
            {
              attempt,
              maxAttempts: WEB_FETCH_MAX_ATTEMPTS,
              category: failure.category,
              code: failure.code,
              error: failure.description,
            },
          );
          await waitBeforeWebFetchRetry(attempt);
          continue;
        }

        const codeSuffix = failure.code ? `, ${failure.code}` : "";
        throw new WebFetchFailedError(
          `Failed to fetch public webpage after ${attempt} attempt${attempt === 1 ? "" : "s"} (${failure.category}${codeSuffix}): ${failure.description}`,
          undefined,
          undefined,
          { reasonCode: getTransportFailureReason(failure) },
        );
      }
    }

    throw new WebFetchFailedError(
      "Public webpage fetch attempts were exhausted",
      undefined,
      undefined,
      { reasonCode: "transport_error" },
    );
  }

  private async fetchPublicUrlResponseOnce(params: {
    url: string;
    headers: Record<string, string>;
    timeoutMs: number;
    ignoreConfiguredPrivateHosts?: boolean;
  }): Promise<{ response: Response; bytes: Uint8Array }> {
    const response = await this.deps.fetchOutboundResponse(params.url, {
      allowedProtocols: ["http:", "https:"],
      headers: params.headers,
      ignoreConfiguredPrivateHosts: params.ignoreConfiguredPrivateHosts,
      maxResponseBytes: PUBLIC_URL_MAX_RESPONSE_BYTES,
      timeoutMs: params.timeoutMs,
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return { response, bytes: new Uint8Array() };
    }
    return {
      response,
      bytes: new Uint8Array(await response.arrayBuffer()),
    };
  }

  fetchFeedCandidateResponse(
    feedUrl: string,
    method: "HEAD" | "GET",
  ): Promise<Response> {
    return this.deps.fetchOutboundResponse(feedUrl, {
      allowedProtocols: ["http:", "https:"],
      headers: {
        accept:
          "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
        "user-agent":
          "Mozilla/5.0 (compatible; MemexBot/1.0; +https://memex.garden)",
      },
      maxResponseBytes: FEED_CANDIDATE_MAX_RESPONSE_BYTES,
      method,
      timeoutMs: FEED_CANDIDATE_TIMEOUT_MS,
    });
  }

  // Firecrawl fetches from its own network, so a destination this service
  // refuses must not be handed to it as a fallback. That includes every
  // redirect hop, so the chain is walked with the same checks a local fetch
  // gets. Other failures don't stop the submission: they are what the
  // provider is there for.
  private assertFirecrawlDestination(
    url: string,
  ): Effect.Effect<void, OutboundRequestBlockedError> {
    return Effect.tryPromise({
      try: async (signal) => {
        const response = await this.deps.fetchOutboundResponse(url, {
          allowedProtocols: ["http:", "https:"],
          ignoreConfiguredPrivateHosts: true,
          signal,
          timeoutMs: REDIRECT_RESOLUTION_TIMEOUT_MS,
        });
        await response.body?.cancel().catch(() => undefined);
      },
      catch: (error) => error,
    }).pipe(
      Effect.catch((error) =>
        error instanceof OutboundRequestBlockedError
          ? Effect.fail(error)
          : Effect.void,
      ),
    );
  }

  fetchFirecrawlWebContentEffect(
    url: string,
    options: { waitForMs?: number; maxAgeMs?: number } = {},
  ): Effect.Effect<FetchedPublicUrlContent, WebFetchFailedError> {
    const { apiKey, baseUrl, maxConcurrency } = this.deps.firecrawl;
    if (!apiKey) {
      return Effect.fail(
        new WebFetchFailedError(
          "Firecrawl API key is not configured",
          undefined,
          "provider",
          { reasonCode: "provider_unavailable" },
        ),
      );
    }

    return Effect.gen({ self: this }, function* () {
      const response = yield* getFirecrawlScrapeSlots(
        maxConcurrency,
      ).withPermit(
        this.scrapeWithRetries({ url, apiKey, baseUrl, ...options }),
      );
      if (!response.ok) {
        yield* Effect.promise(() => discardResponseBody(response));
        return yield* Effect.fail(
          new WebFetchFailedError(
            `Firecrawl scrape failed with status ${response.status}`,
            response.status,
            "provider",
            { reasonCode: "provider_failed" },
          ),
        );
      }

      return yield* Effect.tryPromise({
        try: async () => parseFirecrawlResponse(response, url),
        catch: (error) => error,
      });
    }).pipe(
      Effect.mapError((error) =>
        error instanceof WebFetchFailedError
          ? error
          : new WebFetchFailedError(
              `Failed to scrape webpage with Firecrawl: ${error instanceof Error ? error.message : String(error)}`,
              undefined,
              "provider",
              { reasonCode: "provider_failed" },
            ),
      ),
    );
  }

  private scrapeWithRetries(params: {
    url: string;
    apiKey: string;
    baseUrl: string;
    waitForMs?: number;
    maxAgeMs?: number;
  }): Effect.Effect<Response, unknown> {
    return Effect.gen({ self: this }, function* () {
      for (let attempt = 0; ; attempt += 1) {
        const response = yield* this.fetchFirecrawlScrape(params);
        if (
          response.ok ||
          !FIRECRAWL_RETRYABLE_STATUSES.has(response.status) ||
          attempt === FIRECRAWL_MAX_ATTEMPTS - 1
        ) {
          return response;
        }
        const delayMs = retryDelayMs(response, attempt);
        this.deps.logger.warn(
          "[page-interactions] retrying Firecrawl scrape after retryable response",
          {
            url: params.url,
            status: response.status,
            attempt: attempt + 1,
            maxAttempts: FIRECRAWL_MAX_ATTEMPTS,
            delayMs,
          },
        );
        yield* Effect.promise(() => discardResponseBody(response));
        yield* Effect.sleep(delayMs);
      }
    });
  }

  private fetchFirecrawlScrape(params: {
    url: string;
    apiKey: string;
    baseUrl: string;
    waitForMs?: number;
    maxAgeMs?: number;
  }): Effect.Effect<Response, unknown> {
    return Effect.andThen(
      this.assertFirecrawlDestination(params.url),
      Effect.tryPromise({
        try: (signal) =>
          this.deps.fetch(`${params.baseUrl.replace(/\/$/, "")}/v2/scrape`, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${params.apiKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              url: params.url,
              formats: ["rawHtml"],
              onlyMainContent: false,
              proxy: "auto",
              blockAds: true,
              removeBase64Images: true,
              timeout: FIRECRAWL_SCRAPE_TIMEOUT_MS,
              ...(params.waitForMs !== undefined
                ? { waitFor: params.waitForMs }
                : {}),
              ...(params.maxAgeMs !== undefined
                ? { maxAge: params.maxAgeMs }
                : {}),
            }),
            signal: AbortSignal.any([
              signal,
              AbortSignal.timeout(FIRECRAWL_SCRAPE_TIMEOUT_MS),
            ]),
          }),
        catch: (error) => error,
      }),
    );
  }

  async fetchRedirectResponse(url: string): Promise<Response> {
    const response = await this.deps.fetchOutboundResponse(url, {
      allowedProtocols: ["http:", "https:"],
      timeoutMs: REDIRECT_RESOLUTION_TIMEOUT_MS,
    });
    await response.body?.cancel().catch(() => undefined);
    return response;
  }
}
