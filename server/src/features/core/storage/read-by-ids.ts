import { chunkArray } from "@app/common/features/core/utils/chunk-array";
import { Effect } from "effect";

/**
 * PostgREST repeats the URL of a read in a header of its answer, and Node
 * refuses a header above 16 KB. That is a little more than 400 UUIDs.
 */
const IDS_PER_QUERY = 200;

/** Reads the rows of all IDs, with a safe number of them in each query. */
export function readByIdsEffect<Row>(
  ids: Iterable<string>,
  query: (
    batch: string[],
    signal: AbortSignal,
  ) => PromiseLike<{ data: Row[] | null; error: unknown }>,
): Effect.Effect<Row[], unknown> {
  return Effect.forEach(chunkArray([...new Set(ids)], IDS_PER_QUERY), (batch) =>
    Effect.gen(function* () {
      const { data, error } = yield* Effect.tryPromise({
        try: (signal) => query(batch, signal),
        catch: (cause) => cause,
      });
      if (error) {
        return yield* Effect.fail(error);
      }
      return data ?? [];
    }),
  ).pipe(Effect.map((batches) => batches.flat()));
}
