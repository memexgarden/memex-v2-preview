import { Effect } from "effect";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import type { PdfSourceServiceInterface } from "./types";

export interface PdfSourceServiceDeps {
  fetch: typeof fetch;
  functionsUrl: string;
  apiUrl: string;
}

function isRemoteHttpPdfUrl(url: string): boolean {
  return /^https?:\/\//i.test(url);
}

export class PdfSourceService implements PdfSourceServiceInterface {
  constructor(private readonly deps: PdfSourceServiceDeps) {}

  private isApiStorageObjectUrl(sourceUrl: string): boolean {
    const apiUrl = this.deps.apiUrl.trim();
    if (!apiUrl) {
      return false;
    }

    try {
      const parsedSourceUrl = new URL(sourceUrl);
      const parsedApiUrl = new URL(apiUrl);
      return (
        parsedSourceUrl.origin === parsedApiUrl.origin &&
        parsedSourceUrl.pathname.startsWith("/api/v1/storage/object/")
      );
    } catch {
      return false;
    }
  }

  private getRequestUrl(sourceUrl: string): string {
    if (
      !isRemoteHttpPdfUrl(sourceUrl) ||
      this.isApiStorageObjectUrl(sourceUrl)
    ) {
      return sourceUrl;
    }

    const functionsUrl = this.deps.functionsUrl.replace(/\/$/, "");
    const proxyUrl = new URL(`${functionsUrl}/fetch-pdf-proxy`);
    proxyUrl.searchParams.set("url", sourceUrl);
    return proxyUrl.toString();
  }

  fetchPdfSource(
    sourceUrl: string,
    owner?: AbortSignal,
  ): Effect.Effect<Uint8Array, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (owner?.aborted) {
        return yield* Effect.fail(owner.reason);
      }
      const fiberSignal = yield* Effect.abortSignal;
      const signal = owner ? combineSignals(owner, fiberSignal) : fiberSignal;
      const requestUrl = yield* Effect.try({
        try: () => this.getRequestUrl(sourceUrl),
        catch: (error) => error,
      });
      const response = yield* Effect.tryPromise({
        try: () =>
          this.deps.fetch(requestUrl, { signal }).then((res) => {
            if (signal.aborted || !res.ok) {
              void res.body?.cancel().catch(() => undefined);
              if (signal.aborted) {
                signal.throwIfAborted();
              }
            }
            return res;
          }),
        catch: (error) => error,
      });
      if (!response.ok) {
        return yield* Effect.fail(
          new Error(
            `Failed to fetch PDF source: ${response.status} ${response.statusText}`,
          ),
        );
      }
      const buffer = yield* Effect.tryPromise({
        try: () => response.arrayBuffer(),
        catch: (error) => error,
      });
      if (signal.aborted) {
        return yield* Effect.fail(signal.reason);
      }
      return new Uint8Array(buffer);
    }).pipe(Effect.scoped);
  }
}
