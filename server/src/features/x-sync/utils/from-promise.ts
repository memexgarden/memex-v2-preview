import { Effect } from "effect";

export function fromPromise<A>(
  work: () => Promise<A>,
): Effect.Effect<A, unknown> {
  return Effect.tryPromise({ try: work, catch: (error) => error });
}
