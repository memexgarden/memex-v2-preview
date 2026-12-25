import { Effect } from "effect";
import { attempt } from "./attempt";

/**
 * Longer than the first setup needs (45 seconds). An S3 backup save or a search
 * backfill can take longer.
 */
const REQUEST_TIMEOUT_MS = 60_000;

class InstanceTimeoutError extends Error {
  constructor() {
    super(
      "The server did not answer in time. If you made a change, reload the page to check if it was saved before you try again.",
    );
  }
}

/**
 * Sends one request to an instance and reads its answer. The time limit covers
 * both. The server finishes an accepted admin or setup write, so nothing may
 * send it again by itself.
 */
export function requestInstance<A>({
  url,
  init,
  read,
  fetch = globalThis.fetch,
}: {
  url: string;
  init?: Omit<RequestInit, "signal">;
  read: (response: Response) => Effect.Effect<A, unknown>;
  fetch?: typeof globalThis.fetch;
}): Effect.Effect<A, unknown> {
  return Effect.gen(function* () {
    // The own signal of an attempt ends with the headers, before the body.
    const signal = yield* Effect.abortSignal;
    return yield* read(yield* attempt(() => fetch(url, { ...init, signal })));
  }).pipe(
    Effect.scoped,
    Effect.timeoutOrElse({
      duration: REQUEST_TIMEOUT_MS,
      orElse: () => Effect.fail(new InstanceTimeoutError()),
    }),
  );
}

export const readJson = (response: Response) =>
  attempt((): Promise<unknown> => response.json());

/** The body of an answer that can have no valid JSON. */
export const readOptionalJson = (response: Response) =>
  readJson(response).pipe(Effect.orElseSucceed(() => null));
