import { Effect } from "effect";
import { normalizeKindleCoverUrl } from "@app/common/features/core/utils/content/kindle-cover-url";
import type { SafeOutboundRequestServiceInterface } from "../../core/services/types";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { readEffect } from "../../core/utils/read-effect";

import type {
  BookCover,
  BookMetadataProviderServiceInterface,
  OpenLibraryAuthorDoc,
  OpenLibraryDoc,
  OpenLibrarySearchQuery,
} from "../types";

interface GoogleBooksServiceConfig {
  requestTimeoutMs?: number;
  fetch: typeof globalThis.fetch;
  outbound: Pick<SafeOutboundRequestServiceInterface, "readResponseEffect">;
}

type OpenLibraryResponse = {
  docs?: OpenLibraryDoc[];
};

type OpenLibraryAuthorResponse = {
  docs?: OpenLibraryAuthorDoc[];
};

const MAX_BOOK_COVER_BYTES = 20 * 1024 * 1024;
const OPEN_LIBRARY_SEARCH_URL = "https://openlibrary.org/search.json";
const OPEN_LIBRARY_AUTHOR_SEARCH_URL =
  "https://openlibrary.org/search/authors.json";
const OPEN_LIBRARY_SEARCH_FIELDS = [
  "key",
  "title",
  "author_name",
  "author_key",
  "first_publish_year",
  "publisher",
  "language",
  "isbn",
  "cover_i",
  "edition_key",
  "number_of_pages_median",
  "subject",
  "editions",
  "editions.key",
  "editions.title",
  "editions.subtitle",
  "editions.full_title",
  "editions.publisher",
  "editions.language",
  "editions.isbn",
  "editions.cover_i",
  "editions.number_of_pages",
].join(",");

export class GoogleBooksService implements BookMetadataProviderServiceInterface {
  constructor(private readonly deps: GoogleBooksServiceConfig) {}

  async searchOpenLibrary(params: {
    query: OpenLibrarySearchQuery;
    limit: number;
    signal?: AbortSignal;
  }): Promise<OpenLibraryDoc[]> {
    const url = new URL(OPEN_LIBRARY_SEARCH_URL);
    url.searchParams.set("fields", OPEN_LIBRARY_SEARCH_FIELDS);
    url.searchParams.set("limit", String(params.limit));
    if ("q" in params.query) {
      url.searchParams.set("q", params.query.q);
      if (params.query.authorKey) {
        url.searchParams.set("author_key", params.query.authorKey);
      }
    } else {
      url.searchParams.set("title", params.query.title);
      url.searchParams.set("author", params.query.author);
    }

    return this.fetchJson<OpenLibraryResponse>(
      url,
      "OpenLibrary",
      params.signal,
    ).then((payload) => payload.docs ?? []);
  }

  async searchOpenLibraryAuthors(params: {
    author: string;
    limit: number;
    signal?: AbortSignal;
  }): Promise<OpenLibraryAuthorDoc[]> {
    const url = new URL(OPEN_LIBRARY_AUTHOR_SEARCH_URL);
    url.searchParams.set("q", params.author);
    url.searchParams.set("limit", String(params.limit));

    return this.fetchJson<OpenLibraryAuthorResponse>(
      url,
      "OpenLibrary author",
      params.signal,
    ).then((payload) => payload.docs ?? []);
  }

  fetchBookCoverEffect(sourceUrl: string): Effect.Effect<BookCover, unknown> {
    return Effect.suspend(() => {
      const protocolNormalizedUrl = sourceUrl.startsWith("//")
        ? `https:${sourceUrl}`
        : sourceUrl;
      const normalizedUrl =
        normalizeKindleCoverUrl(protocolNormalizedUrl) ?? protocolNormalizedUrl;
      return this.deps.outbound.readResponseEffect(
        normalizedUrl,
        {
          allowedProtocols: ["http:", "https:"],
          maxResponseBytes: MAX_BOOK_COVER_BYTES,
          timeoutMs: null,
          headers: {
            Accept:
              "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
            "User-Agent":
              "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36",
          },
        },
        (response) => {
          if (!response.ok) {
            return Effect.fail(
              new Error(`Failed to fetch book cover: ${response.status}`),
            );
          }
          const contentType =
            response.headers.get("content-type")?.split(";")[0]?.trim() ||
            "image/jpeg";
          if (!contentType.startsWith("image/")) {
            return Effect.fail(
              new Error(`Fetched book cover was not an image: ${contentType}`),
            );
          }
          return Effect.tryPromise({
            try: async () => ({
              bytes: new Uint8Array(await response.arrayBuffer()),
              contentType,
            }),
            catch: (error) => error,
          });
        },
      );
    });
  }

  private fetchJson<T>(
    url: URL,
    requestName: string,
    stop?: AbortSignal,
  ): Promise<T> {
    return runBoundaryEffect(
      // One step, so that the time limit covers the headers and the body.
      readEffect(async (signal) => {
        const response = await this.deps.fetch(url, { signal });
        if (!response.ok) {
          throw new Error(
            `${requestName} request failed with status ${response.status}`,
          );
        }
        return (await response.json()) as T;
      }).pipe(
        Effect.timeoutOrElse({
          duration: this.deps.requestTimeoutMs ?? 10_000,
          orElse: () => Effect.fail(new Error("This operation was aborted")),
        }),
      ),
      { signal: stop },
    );
  }
}
