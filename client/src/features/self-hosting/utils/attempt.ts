import { Effect } from "effect";

/** A Promise call as an Effect that keeps the error as it is. */
export const attempt = <A>(
  run: (signal: AbortSignal) => Promise<A>,
): Effect.Effect<A, unknown> =>
  Effect.tryPromise({ try: run, catch: (error) => error });
