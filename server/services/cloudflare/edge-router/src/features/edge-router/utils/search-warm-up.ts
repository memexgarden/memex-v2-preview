import { Effect } from "effect";
import { attempt } from "./attempt";

// The limit that the router gives each request to a function.
const WARM_UP_TIMEOUT_MS = 120_000;

export const SEARCH_WARM_UP_FUNCTION_PATH = "/api/v1/functions/stream-search";

const warmUp = ({
  origin,
  publishableKey,
}: {
  origin: string;
  publishableKey: string;
}) =>
  Effect.gen(function* () {
    const response = yield* attempt((signal) =>
      fetch(`${origin.replace(/\/$/, "")}${SEARCH_WARM_UP_FUNCTION_PATH}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-memex-key": publishableKey,
        },
        body: JSON.stringify({ warmUp: true, warmConnections: true }),
        signal: AbortSignal.any([
          signal,
          AbortSignal.timeout(WARM_UP_TIMEOUT_MS),
        ]),
      }),
    );
    if (!response.ok) {
      return yield* Effect.fail(
        new Error(
          `Search function warm-up failed with status ${response.status}`,
        ),
      );
    }
  });

// Keeps one search function instance and its upstream Qdrant/PostgREST
// connections warm in the pinned region, so a search after a quiet period
// does not wait for cold starts or TLS handshakes.
export const warmUpSearchFunction = (target: {
  origin: string;
  publishableKey: string;
}): Promise<void> => Effect.runPromise(warmUp(target));
