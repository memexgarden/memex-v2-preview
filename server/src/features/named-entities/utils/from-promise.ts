import { Effect } from "effect";

export function fromPromise<A>(
  run: (signal: AbortSignal) => Promise<A>,
): Effect.Effect<A, unknown> {
  return Effect.tryPromise({ try: run, catch: (error) => error });
}
