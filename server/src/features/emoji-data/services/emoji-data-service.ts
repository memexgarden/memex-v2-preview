import { Effect } from "effect";
import type { EmojiDataServiceInterface } from "./types";

const EMOJIBASE_CDN_BASE_URL =
  "https://cdn.jsdelivr.net/npm/emojibase-data@latest";
const EMOJI_DATA_CACHE_CONTROL =
  "public, max-age=604800, stale-while-revalidate=86400";
const EMOJI_DATA_FETCH_TIMEOUT_MS = 15_000;

type EmojiDataRequest = Parameters<
  EmojiDataServiceInterface["fetchEmojiData"]
>[0];

export class EmojiDataService implements EmojiDataServiceInterface {
  constructor(private readonly deps: { fetch: typeof globalThis.fetch }) {}

  /** A reader that leaves ends the CDN request. The limit ends at the headers. */
  fetchEmojiData(params: EmojiDataRequest): Effect.Effect<Response, unknown> {
    return Effect.gen({ self: this }, function* () {
      const headers = new Headers();
      if (params.ifNoneMatch) {
        headers.set("if-none-match", params.ifNoneMatch);
      }
      if (params.ifModifiedSince) {
        headers.set("if-modified-since", params.ifModifiedSince);
      }

      const upstreamResponse = yield* Effect.tryPromise({
        try: (signal) =>
          this.deps.fetch(
            `${EMOJIBASE_CDN_BASE_URL}/${params.locale}/${params.fileName}`,
            { method: params.method, headers, signal },
          ),
        catch: (error) => error,
      }).pipe(
        Effect.timeoutOrElse({
          duration: EMOJI_DATA_FETCH_TIMEOUT_MS,
          orElse: () =>
            Effect.fail(
              new DOMException("This operation was aborted", "AbortError"),
            ),
        }),
      );
      const responseHeaders = this.buildResponseHeaders(upstreamResponse);

      if (upstreamResponse.status === 304 || params.method === "HEAD") {
        return new Response(null, {
          status: upstreamResponse.status,
          headers: responseHeaders,
        });
      }

      if (!upstreamResponse.ok) {
        return new Response(
          JSON.stringify({ error: "Emoji data fetch failed" }),
          {
            status: upstreamResponse.status,
            headers: { "Content-Type": "application/json" },
          },
        );
      }

      return new Response(upstreamResponse.body, {
        status: upstreamResponse.status,
        headers: responseHeaders,
      });
    });
  }

  private buildResponseHeaders(upstreamResponse: Response): Headers {
    const headers = new Headers();
    const contentType = upstreamResponse.headers.get("content-type");
    const etag = upstreamResponse.headers.get("etag");
    const lastModified = upstreamResponse.headers.get("last-modified");

    headers.set("Cache-Control", EMOJI_DATA_CACHE_CONTROL);
    headers.set("Vary", "Accept-Encoding");
    headers.set(
      "Content-Type",
      contentType ?? "application/json; charset=utf-8",
    );

    if (etag) {
      headers.set("ETag", etag);
    }
    if (lastModified) {
      headers.set("Last-Modified", lastModified);
    }

    return headers;
  }
}
