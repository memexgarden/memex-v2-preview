import { Effect } from "effect";
import type { DirectPgClient, DirectPgPool } from "../utils/direct-pg-pool";

type PostgrestSuccessData<Result> =
  Extract<Result, { error: null }> extends { data: infer Data } ? Data : never;

/**
 * Runs a PostgREST read query as a lazy Effect with a typed failure channel.
 *
 * Per-driver cancellation (PostgREST over HTTP fetch):
 * Supplies the Effect fiber's AbortSignal so callers attach `.abortSignal(signal)`
 * before terminal modifiers like `.maybeSingle()` or `.single()`. Interrupting
 * the fiber aborts the in-flight HTTP request and releases transport resources.
 * Never pass a caller signal to writes (Rule W).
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
 * Runs a direct `pg` read operation as a lazy Effect.
 *
 * Per-driver cancellation (node-postgres `pg`):
 * `pg` cannot cancel a mid-flight SQL statement through AbortSignal.
 * Checks `signal.aborted` before pool acquisition, before and after
 * `pool.connect()`, and after `run(client, signal)` settles. Interrupting the
 * fiber stops the caller immediately so late results start no dependent work.
 * Any in-flight `pg` connection or query finishes or rolls back before
 * `client.release(discard)` runs, so pooled connections are neither leaked nor
 * returned while busy.
 */
export function readDirectPgEffect<T>(params: {
  getPool: () => Promise<DirectPgPool>;
  run: (client: DirectPgClient, signal: AbortSignal) => Promise<T>;
  onError?: (error: unknown) => void;
}): Effect.Effect<T, unknown> {
  return Effect.tryPromise({
    try: async (signal) => {
      signal.throwIfAborted();
      const pool = await params.getPool();
      signal.throwIfAborted();
      let client: DirectPgClient | undefined;
      let discard = false;
      try {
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
 * Runs a read-only direct `pg` transaction (`BEGIN` -> optional `setup` ->
 * `query` -> `COMMIT`), checking `signal` between SQL statements and rolling
 * back when the caller aborts or a statement fails.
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
