import { Effect } from "effect";

/**
 * Turns an error that a normal function throws inside the work into a failure.
 * Without it, the error is a defect and skips `Effect.result` and `Effect.catch`.
 */
export const failOnThrow = <A, E>(
  work: Effect.Effect<A, E>,
): Effect.Effect<A, unknown> =>
  Effect.catchDefect(work, (error) => Effect.fail(error));
