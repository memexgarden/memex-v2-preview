import { Effect } from "effect";

export function readDatabase<Result extends { data: unknown; error: unknown }>(
  query: () => { abortSignal(signal: AbortSignal): PromiseLike<Result> },
): Effect.Effect<Result["data"]> {
  return Effect.gen(function* () {
    const { data, error } = yield* Effect.promise((signal) =>
      query().abortSignal(signal),
    );
    if (error) return yield* Effect.die(error);
    return data;
  });
}
