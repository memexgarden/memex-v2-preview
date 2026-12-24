import { Effect } from "effect";

export const attempt = <A>(
  run: (signal: AbortSignal) => Promise<A>,
): Effect.Effect<A, unknown> =>
  Effect.tryPromise({ try: run, catch: (error) => error });
