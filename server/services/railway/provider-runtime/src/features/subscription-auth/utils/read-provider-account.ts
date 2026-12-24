import { Effect } from "effect";
import { attempt } from "./subscription-credential-helpers";

const ACCOUNT_REQUEST_LIMIT_MS = 10_000;

/** Reads an identity document of a provider. The limit includes its body. */
export function readProviderAccount(params: {
  url: string;
  headers?: Record<string, string>;
  /** The error text for an answer that is not successful. */
  refused: string;
}): Effect.Effect<unknown, unknown> {
  return Effect.suspend(() => {
    // One signal for the headers and the body, so an interruption stops both.
    const interrupted = new AbortController();
    return Effect.gen(function* () {
      const response = yield* attempt(() =>
        fetch(params.url, {
          headers: params.headers,
          signal: AbortSignal.any([
            interrupted.signal,
            AbortSignal.timeout(ACCOUNT_REQUEST_LIMIT_MS),
          ]),
          redirect: "error",
        }),
      );
      if (!response.ok) return yield* Effect.fail(new Error(params.refused));
      return yield* attempt(() => response.json());
    }).pipe(Effect.onInterrupt(() => Effect.sync(() => interrupted.abort())));
  });
}
