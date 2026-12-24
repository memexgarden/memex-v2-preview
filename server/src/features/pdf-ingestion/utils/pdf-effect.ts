import { Effect, Schedule } from "effect";

/** Runs a Promise operation in an Effect and keeps the error that it threw. */
export function attempt<A>(work: () => Promise<A>): Effect.Effect<A, unknown> {
  return Effect.tryPromise({ try: work, catch: (error) => error });
}

/** For writes that must not get lost when the connection drops for a moment. */
export const DATABASE_RETRY = {
  times: 2,
  schedule: Schedule.exponential("500 millis"),
};
