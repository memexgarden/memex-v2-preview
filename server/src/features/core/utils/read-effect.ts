import { Effect } from "effect";

/**
 * One read step of a request. Interruption aborts its signal and starts no
 * later step. Do not use this for writes: a submitted write must finish.
 */
export function readEffect<A>(
  read: (signal: AbortSignal) => PromiseLike<A>,
): Effect.Effect<A, unknown> {
  return Effect.tryPromise({ try: read, catch: (error) => error });
}
