import { Effect } from "effect";
import type { TwitterVideoSummaryAssetServiceInterface } from "../types";

export interface TwitterVideoSummaryAssetServiceDeps {
  fetch: typeof fetch;
}

export class TwitterVideoSummaryAssetService implements TwitterVideoSummaryAssetServiceInterface {
  constructor(private readonly deps: TwitterVideoSummaryAssetServiceDeps) {}

  fetchSvg(url: string): Effect.Effect<string, Error> {
    return Effect.gen({ self: this }, function* () {
      const response = yield* Effect.tryPromise({
        try: (signal) =>
          this.deps.fetch(url, { signal }).then((response) => {
            // Headers can arrive after the owner stopped waiting.
            if (signal.aborted || !response.ok) {
              void response.body?.cancel().catch(() => undefined);
            }
            return response;
          }),
        catch: toError,
      });
      if (!response.ok) {
        return yield* Effect.fail(
          new Error(
            `Failed to load Twitter video summary asset: ${response.status} ${response.statusText}`,
          ),
        );
      }
      return yield* Effect.tryPromise({
        try: () => response.text(),
        catch: toError,
      });
    });
  }
}

const toError = (cause: unknown): Error =>
  cause instanceof Error ? cause : new Error(String(cause), { cause });
