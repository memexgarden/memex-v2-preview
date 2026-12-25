import { Effect } from "effect";
import { attempt, attemptSync } from "./worker-effects.mjs";

/**
 * Each redirect hop is resolved and checked again, so a public URL cannot
 * redirect to a private address. The response body belongs to the scope of the
 * caller: read it before the scope ends.
 */
export function fetchPublicRemoteUrlEffect(
  rawUrl,
  init,
  resolveDestination,
  { createBlockedRemoteUrlError, maxRedirects, requestRemoteDestination },
) {
  return Effect.gen(function* () {
    const scopeSignal = yield* Effect.abortSignal;
    const signal = init.signal
      ? AbortSignal.any([init.signal, scopeSignal])
      : scopeSignal;
    let destination = yield* attempt(() => resolveDestination(rawUrl));

    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      const response = yield* requestRemoteDestination(destination, {
        ...init,
        signal,
      });
      if (
        response.status < 300 ||
        response.status >= 400 ||
        response.status === 304
      ) {
        return { response, finalUrl: destination.url.toString() };
      }

      yield* attempt(() => response.body?.cancel()).pipe(Effect.ignore);
      const location = response.headers.get("location");
      if (!location) {
        return yield* Effect.fail(
          new Error("Remote redirect is missing a destination"),
        );
      }
      const currentUrl = destination.url;
      const nextUrl = yield* attemptSync(() => new URL(location, currentUrl));
      if (currentUrl.protocol === "https:" && nextUrl.protocol !== "https:") {
        return yield* Effect.fail(createBlockedRemoteUrlError());
      }
      destination = yield* attempt(() => resolveDestination(nextUrl));
    }

    return yield* Effect.fail(
      new Error("Remote request exceeded redirect limit"),
    );
  });
}
