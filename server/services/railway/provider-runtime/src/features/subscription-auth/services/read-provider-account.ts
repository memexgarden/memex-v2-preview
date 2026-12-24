import { Effect } from "effect";
import { attempt } from "../utils/subscription-credential-helpers";

const ACCOUNT_REQUEST_LIMIT_MS = 10_000;

/** Reads an identity document of a provider. The limit includes its body. */
export function readProviderAccount(params: {
  url: string;
  headers?: Record<string, string>;
  /** The error text for an answer that is not successful. */
  refused: string;
}): Effect.Effect<unknown, unknown> {
  return Effect.gen(function* () {
    const response = yield* Effect.tryPromise({
      try: (interrupted) =>
        fetch(params.url, {
          headers: params.headers,
          signal: AbortSignal.any([
            interrupted,
            AbortSignal.timeout(ACCOUNT_REQUEST_LIMIT_MS),
          ]),
          redirect: "error",
        }),
      catch: (error) => error,
    });
    if (!response.ok) return yield* Effect.fail(new Error(params.refused));
    return yield* attempt(() => response.json());
  });
}
