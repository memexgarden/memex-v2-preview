import { Effect } from "effect";
import type { HighlightProxyServiceInterface } from "./types";

export class HighlightProxyService implements HighlightProxyServiceInterface {
  constructor(private readonly deps: { fetch: typeof globalThis.fetch }) {}

  fetchResource(url: string): Effect.Effect<Blob | null, unknown> {
    return this.download(url, (response) =>
      response.ok ? response.blob() : Promise.resolve(null),
    );
  }

  fetchFrameHtml(
    url: string,
  ): Effect.Effect<{ ok: boolean; status: number; text: string }, unknown> {
    return this.download(url, (response) =>
      response.text().then((text) => ({
        ok: response.ok,
        status: response.status,
        text,
      })),
    );
  }

  /** A stop ends the request, and also a body that is still on its way. */
  private download<A>(
    url: string,
    read: (response: Response) => Promise<A>,
  ): Effect.Effect<A, unknown> {
    return Effect.suspend(() => {
      const connection = new AbortController();
      return Effect.tryPromise({
        try: () => this.deps.fetch(url, { signal: connection.signal }),
        catch: (error) => error,
      }).pipe(
        Effect.flatMap((response) =>
          Effect.tryPromise({
            try: () => read(response),
            catch: (error) => error,
          }),
        ),
        Effect.onInterrupt(() => Effect.sync(() => connection.abort())),
      );
    });
  }
}
