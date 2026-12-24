import { Effect, Schedule } from "effect";

/** For database steps that a short loss of the connection must not end. */
export const DATABASE_RETRY = {
  times: 2,
  schedule: Schedule.exponential("500 millis"),
};

/**
 * One step of an Effect that a Promise API does. A thrown error and a
 * rejection both become the failure of the step, unchanged.
 */
export function attempt<A>(
  run: (signal: AbortSignal) => PromiseLike<A>,
): Effect.Effect<A, unknown> {
  return Effect.tryPromise({ try: run, catch: (error) => error });
}

/** A write. A stop waits for its answer, so no write runs without an owner. */
export function attemptWrite<A>(
  run: () => PromiseLike<A>,
): Effect.Effect<A, unknown> {
  return Effect.uninterruptible(attempt(run));
}

/**
 * A read, or a write that may run twice. A stop waits for it, because an
 * abandoned write can still reach the database.
 */
export function databaseStep<A>(
  run: () => PromiseLike<A>,
): Effect.Effect<A, unknown> {
  return attempt(run).pipe(
    Effect.retry(DATABASE_RETRY),
    Effect.uninterruptible,
  );
}

/** A synchronous step that can throw, such as an input check. */
export function attemptSync<A>(run: () => A): Effect.Effect<A, unknown> {
  return Effect.try({ try: run, catch: (error) => error });
}
