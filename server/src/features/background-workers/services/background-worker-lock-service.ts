import { Effect, type Scope } from "effect";
import { attempt } from "../../core/utils/attempt";

export type AdvisoryLockClient = {
  connect(): Promise<unknown>;
  query(
    sql: string,
    values?: unknown[],
  ): Promise<{ rows: Array<Record<string, unknown>> }>;
  end(): Promise<void>;
  on(event: "error", listener: (error: Error) => void): unknown;
};

export type ExclusiveRunResult<Result> =
  { acquired: true; result: Result } | { acquired: false };

type LockParams = {
  lockName: string;
  onClientError: (error: Error) => void;
};

interface BackgroundWorkerLockServiceInterface {
  runExclusive<Result>(
    params: LockParams & { job: Effect.Effect<Result, unknown> },
  ): Effect.Effect<ExclusiveRunResult<Result>, unknown>;
  waitForPredecessor(
    params: LockParams,
  ): Effect.Effect<void, unknown, Scope.Scope>;
}

/**
 * Starts a job after it acquires a Postgres session advisory lock. A replica
 * that finds the lock held skips the run. If the session ends during the job,
 * Postgres releases the lock and the job can continue.
 */
export class BackgroundWorkerLockService implements BackgroundWorkerLockServiceInterface {
  constructor(
    private readonly deps: { createClient: () => AdvisoryLockClient },
  ) {}

  runExclusive<Result>(
    params: LockParams & { job: Effect.Effect<Result, unknown> },
  ): Effect.Effect<ExclusiveRunResult<Result>, unknown> {
    return Effect.scoped(
      Effect.gen({ self: this }, function* () {
        const client = yield* this.openSession(params.onClientError);
        const { rows } = yield* attempt(() =>
          client.query(
            "select pg_try_advisory_lock(hashtext($1)) as acquired",
            [params.lockName],
          ),
        );
        if (rows[0]?.acquired !== true) return { acquired: false };
        return { acquired: true, result: yield* params.job };
      }),
    );
  }

  /**
   * Ends when no older process holds the name, and holds it until the scope
   * closes. During a deploy the new process so waits for the old one to end,
   * and then sees each item that the old one left unfinished.
   */
  waitForPredecessor(
    params: LockParams,
  ): Effect.Effect<void, unknown, Scope.Scope> {
    return Effect.gen({ self: this }, function* () {
      const client = yield* this.openSession(params.onClientError);
      yield* attempt(() =>
        client.query("select pg_advisory_lock(hashtext($1))", [
          params.lockName,
        ]),
      );
    });
  }

  /** Ending the session releases its advisory lock. */
  private openSession(
    onClientError: (error: Error) => void,
  ): Effect.Effect<AdvisoryLockClient, unknown, Scope.Scope> {
    return Effect.acquireRelease(
      Effect.sync(() => {
        const client = this.deps.createClient();
        client.on("error", onClientError);
        return client;
      }),
      (client) =>
        attempt(() => client.end()).pipe(
          Effect.catch((error) =>
            Effect.sync(() =>
              onClientError(
                error instanceof Error ? error : new Error(String(error)),
              ),
            ),
          ),
        ),
    ).pipe(Effect.tap((client) => attempt(() => client.connect())));
  }
}
