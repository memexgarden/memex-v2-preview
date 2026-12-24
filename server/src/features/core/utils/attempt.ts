import { Effect } from "effect";

/**
 * One step of an Effect that a Promise API does. A thrown error and a
 * rejection both become the failure of the step, unchanged.
 */
export function attempt<A>(
  run: () => PromiseLike<A>,
): Effect.Effect<A, unknown> {
  return Effect.tryPromise({ try: run, catch: (error) => error });
}

/** A write. A stop waits for its answer, so no write runs without an owner. */
export function attemptWrite<A>(
  run: () => PromiseLike<A>,
): Effect.Effect<A, unknown> {
  return Effect.uninterruptible(attempt(run));
}

/** A synchronous step that can throw, such as an input check. */
export function attemptSync<A>(run: () => A): Effect.Effect<A, unknown> {
  return Effect.try({ try: run, catch: (error) => error });
}
