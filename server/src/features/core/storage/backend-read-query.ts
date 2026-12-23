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

/**
 * Binds a Promise-based PostgREST read to the signal of its caller, if it has
 * one. Call it before `.maybeSingle()` or `.single()`, and never for a write.
 */
export function withReadSignal<
  Query extends { abortSignal(signal: AbortSignal): Query },
>(query: Query, signal: AbortSignal | undefined): Query {
  return signal ? query.abortSignal(signal) : query;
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
  getPool: () => Promise<DirectPgPool>;
  run: (client: DirectPgClient, signal: AbortSignal) => Promise<T>;
  onError?: (error: unknown) => void;
}): Effect.Effect<T, unknown> {
  return Effect.tryPromise({
    try: async (signal) => {
      let client: DirectPgClient | undefined;
      let discard = false;
      try {
        signal.throwIfAborted();
        const pool = await params.getPool();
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
      params.onRollbackError?.(rollbackError);
      // Rethrow rollback failure on caller abort so the outer release discards
      // a connection left in an unknown transaction state.
      if (signal.aborted && error === signal.reason) {
        throw rollbackError;
      }
    }
    throw error;
  }
}
