import { Effect } from "effect";
import { normalizeMarketplaceDomain } from "../utils/kindle-marketplace-domain";
import type { KindleImportHttpServiceInterface } from "./types";

const FETCH_TIMEOUT_MS = 15_000;

const KINDLE_MARKETPLACE_DOMAINS = new Set([
  "amazon.ae",
  "amazon.ca",
  "amazon.cn",
  "amazon.co.jp",
  "amazon.co.uk",
  "amazon.com",
  "amazon.com.au",
  "amazon.com.be",
  "amazon.com.br",
  "amazon.com.mx",
  "amazon.com.tr",
  "amazon.de",
  "amazon.eg",
  "amazon.es",
  "amazon.fr",
  "amazon.ie",
  "amazon.in",
  "amazon.it",
  "amazon.nl",
  "amazon.pl",
  "amazon.sa",
  "amazon.se",
  "amazon.sg",
]);

export function isKindleMarketplaceDomain(domain: string): boolean {
  return KINDLE_MARKETPLACE_DOMAINS.has(normalizeMarketplaceDomain(domain));
}

async function readPage(response: Response): Promise<string> {
  if (response.status === 401 || response.status === 403) {
    throw new Error("Kindle session is not authorized");
  }
  if (!response.ok) {
    throw new Error(`Kindle request failed (${response.status})`);
  }
  return response.text();
}

export class KindleImportHttpService implements KindleImportHttpServiceInterface {
  constructor(private readonly deps: { fetch: typeof globalThis.fetch }) {}

  getNotebookUrl(marketplaceDomain: string): string {
    return `https://read.${normalizeMarketplaceDomain(marketplaceDomain)}/notebook`;
  }

  getDigitalLibraryUrls(marketplaceDomain: string): string[] {
    const domain = normalizeMarketplaceDomain(marketplaceDomain);
    return [
      `https://www.${domain}/hz/mycd/digital-console/contentlist/booksAll/dateDsc/`,
      `https://www.${domain}/gp/digital/fiona/manage`,
      `https://www.${domain}/gp/digital/your-account/order-summary.html`,
      `https://read.${domain}/kindle-library/search?query=&libraryType=BOOKS`,
    ];
  }

  getKindleLibraryUrl(marketplaceDomain: string): string {
    return `https://read.${normalizeMarketplaceDomain(marketplaceDomain)}/kindle-library`;
  }

  fetchLibrarySearchPage(
    params: Parameters<
      KindleImportHttpServiceInterface["fetchLibrarySearchPage"]
    >[0],
  ): Effect.Effect<string, unknown> {
    const query = new URLSearchParams({
      query: "",
      libraryType: "BOOKS",
      sortType: "recency",
      querySize: "50",
    });
    if (params.paginationToken) {
      query.set("paginationToken", params.paginationToken);
    }
    return this.fetchText(
      `${this.getKindleLibraryUrl(params.marketplaceDomain)}/search?${query}`,
    );
  }

  fetchNotebookPage(marketplaceDomain: string): Effect.Effect<string, unknown> {
    return this.fetchText(this.getNotebookUrl(marketplaceDomain));
  }

  fetchDigitalLibraryPage(url: string): Effect.Effect<string, unknown> {
    return this.fetchText(url);
  }

  /** The time limit covers the body too, and ends the request. */
  private fetchText(url: string): Effect.Effect<string, unknown> {
    return Effect.tryPromise({
      try: async (signal) =>
        readPage(
          await this.deps.fetch(url, {
            credentials: "include",
            signal,
            headers: {
              accept: "text/html,application/json;q=0.9,*/*;q=0.8",
            },
          }),
        ),
      catch: (error) => error,
    }).pipe(
      Effect.timeoutOrElse({
        duration: FETCH_TIMEOUT_MS,
        orElse: () => Effect.fail(AbortSignal.abort().reason as unknown),
      }),
    );
  }
}
