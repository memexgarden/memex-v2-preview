import { Effect, type Scope } from "effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import type { MarketingImageServiceInterface } from "../types";

export class FetchMarketingImageService implements MarketingImageServiceInterface {
  constructor(private readonly deps: { fetch: typeof globalThis.fetch }) {}

  fetchImage(url: string): Effect.Effect<Response, unknown, Scope.Scope> {
    return Effect.gen({ self: this }, function* () {
      const signal = yield* Effect.abortSignal;
      return yield* cacheRead(() => this.deps.fetch(url, { signal }));
    });
  }
}
