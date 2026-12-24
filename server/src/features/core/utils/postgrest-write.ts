import { Effect } from "effect";

type SuccessData<Result> =
  Extract<Result, { error: null }> extends { data: infer Data } ? Data : never;

/**
 * Runs one PostgREST write as a lazy Effect. A submitted write finishes, so it
 * takes no signal.
 */
export function writePostgrestEffect<
  Result extends { data: unknown; error: unknown },
>(
  query: () => PromiseLike<Result>,
): Effect.Effect<SuccessData<Result>, unknown> {
  return Effect.gen(function* () {
    const { data, error } = yield* Effect.tryPromise({
      try: query,
      catch: (cause) => cause,
    });
    if (error) {
      return yield* Effect.fail(error);
    }
    return data as SuccessData<Result>;
  }).pipe(Effect.uninterruptible);
}
