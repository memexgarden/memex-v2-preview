import { Effect } from "effect";
import type { DirectPgClient, DirectPgPool } from "../utils/direct-pg-pool";

type PostgrestSuccessData<Result> =
  Extract<Result, { error: null }> extends { data: infer Data } ? Data : never;

/**
 * Runs a PostgREST read as a lazy Effect with a typed failure channel.
 *
 * Attach the signal with `.abortSignal(signal)` before `.maybeSingle()` or
 * `.single()`. Interruption aborts the HTTP request. It gives no promise that
 * the database stops the SQL. Do not use this for writes (Rule W).
 */
export function readPostgrestEffect<
  Result extends { data: unknown; error: unknown },
>(
  query: (signal: AbortSignal) => PromiseLike<Result>,
): Effect.Effect<PostgrestSuccessData<Result>, unknown> {
  return Effect.gen(function* () {
    const { data, error } = yield* Effect.tryPromise({
      try: (signal) => query(signal),
      catch: (cause) => cause,
    });
    if (error) {
      return yield* Effect.fail(error);
    }
    return data as PostgrestSuccessData<Result>;
  });
}

const LOWEST_ID = "00000000-0000-0000-0000-000000000000";
/** The row limit of the server. A page cannot be larger. */
export const READ_PAGE_SIZE = 1000;

/**
 * Reads all rows of a query in pages. PostgREST ends each answer at its row
 * limit without an error, so one request can lose rows.
 *
 * The query selects a unique UUID as `id`, filters it with `gt` on `afterId`,
 * orders by it and takes at most `READ_PAGE_SIZE` rows.
 */
export function readAllRowsEffect<Row extends { id: string }>(
  query: (page: {
    afterId: string;
    signal: AbortSignal;
  }) => PromiseLike<{ data: Row[] | null; error: unknown }>,
): Effect.Effect<Row[], unknown> {
  return Effect.gen(function* () {
    const rows: Row[] = [];
    for (;;) {
      const afterId = rows.at(-1)?.id ?? LOWEST_ID;
      const { data, error } = yield* Effect.tryPromise({
        try: (signal) => query({ afterId, signal }),
        catch: (cause) => cause,
      });
      if (error) {
        return yield* Effect.fail(error);
      }
      // The server can cap a page below the requested limit.
      if (!data?.length) {
        return rows;
      }
      for (const row of data) {
        rows.push(row);
      }
    }
  });
}

/**
 * Runs a PostgREST read query as a lazy Effect where database failures die,
 * matching Storage methods with `Effect.Effect<A>` signatures.
 */
export function readPostgrestOrDieEffect<
  Result extends { data: unknown; error: unknown },
>(
  query: (signal: AbortSignal) => PromiseLike<Result>,
): Effect.Effect<PostgrestSuccessData<Result>> {
  return Effect.gen(function* () {
    const { data, error } = yield* Effect.promise((signal) => query(signal));
    if (error) {
      return yield* Effect.die(error);
    }
    return data as PostgrestSuccessData<Result>;
  });
}

/**
 * Runs a direct `pg` read as a lazy Effect.
 *
 * `pg` takes no AbortSignal and this module sends no cancel request, so the
 * database finishes a statement that has started. Interruption ends the
 * caller's wait at once. A read that still waits for a connection starts no SQL.
 * The connection returns to the pool only after its statement settles.
 */
export function readDirectPgEffect<T>(params: {
  getPool: () => Effect.Effect<DirectPgPool, unknown>;
  run: (client: DirectPgClient, signal: AbortSignal) => Promise<T>;
  onError?: (error: unknown) => void;
}): Effect.Effect<T, unknown> {
  const read = (pool: DirectPgPool) =>
    Effect.tryPromise({
      try: async (signal) => {
        let client: DirectPgClient | undefined;
        let discard = false;
        try {
          signal.throwIfAborted();
          client = await pool.connect();
          signal.throwIfAborted();
          const result = await params.run(client, signal);
          signal.throwIfAborted();
          return result;
        } catch (error) {
          const isCallerAbort = signal.aborted && error === signal.reason;
          if (!isCallerAbort) {
            discard = true;
            if (!signal.aborted) {
              params.onError?.(error);
            }
          }
          throw error;
        } finally {
          client?.release(discard);
        }
      },
      catch: (error) => error,
    });
  return Effect.suspend(params.getPool).pipe(
    Effect.tapError((error) => Effect.sync(() => params.onError?.(error))),
    Effect.flatMap(read),
  );
}

/**
 * Runs a read-only transaction. An abort skips the statements that have not
 * started and rolls back, so the connection stays usable.
 */
export async function runDirectPgReadTransaction<T>(params: {
  client: DirectPgClient;
  signal: AbortSignal;
  setup?: (client: DirectPgClient) => Promise<void>;
  query: (client: DirectPgClient) => Promise<T>;
  onRollbackError?: (error: unknown) => void;
}): Promise<T> {
  const { client, signal } = params;
  signal.throwIfAborted();
  await client.query("BEGIN");
  try {
    signal.throwIfAborted();
    if (params.setup) {
      await params.setup(client);
      signal.throwIfAborted();
    }
    const result = await params.query(client);
    signal.throwIfAborted();
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch (rollbackError) {
      // Rethrow rollback failure on caller abort so the outer release discards
      // a connection left in an unknown transaction state. In other cases the
      // caller reports the first failure and discards the connection.
      if (signal.aborted && error === signal.reason) {
        params.onRollbackError?.(rollbackError);
        throw rollbackError;
      }
    }
    throw error;
  }
}
