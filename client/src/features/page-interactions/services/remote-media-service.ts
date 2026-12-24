import { Effect } from "effect";
import type { RemoteMediaServiceInterface, RemotePdfSource } from "./types";
import { RemoteMediaHttpError } from "../utils/remote-media-http-error";

export interface RemoteMediaServiceDeps {
  fetch: typeof fetch;
  functionsUrl: string;
}

const FETCH_PDF_PROXY_FUNCTION_NAME = "fetch-pdf-proxy";

export class RemoteMediaService implements RemoteMediaServiceInterface {
  constructor(private readonly deps: RemoteMediaServiceDeps) {}

  /** Downloads the file. An interruption stops the request and its body. */
  fetchPdfSource(sourceUrl: string): Effect.Effect<RemotePdfSource, unknown> {
    return Effect.gen({ self: this }, function* () {
      const signal = yield* Effect.abortSignal;
      const response = yield* Effect.tryPromise({
        try: async () => {
          const baseFunctionsUrl = this.deps.functionsUrl.replace(/\/$/, "");
          const proxyUrl = new URL(
            `${baseFunctionsUrl}/${FETCH_PDF_PROXY_FUNCTION_NAME}`,
          );
          proxyUrl.searchParams.set("url", sourceUrl);
          return this.deps.fetch(proxyUrl.toString(), { signal });
        },
        catch: (error) => error,
      });
      if (!response.ok) {
        return yield* Effect.fail(
          new RemoteMediaHttpError("pdf", response.status, response.statusText),
        );
      }

      const buffer = yield* Effect.tryPromise({
        try: () => response.arrayBuffer(),
        catch: (error) => error,
      });
      return {
        bytes: new Uint8Array(buffer),
        resolvedSourceUrl:
          response.headers.get("x-pdf-proxy-source-url")?.trim() || sourceUrl,
        contentDisposition:
          response.headers.get("Content-Disposition") ??
          response.headers.get("content-disposition"),
      };
    }).pipe(Effect.scoped);
  }
}
