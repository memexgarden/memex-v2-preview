import type { Effect, Scope } from "effect";

export interface MarketingImageServiceInterface {
  /** The request and the read of its body stop when the scope closes. */
  fetchImage(url: string): Effect.Effect<Response, unknown, Scope.Scope>;
}
