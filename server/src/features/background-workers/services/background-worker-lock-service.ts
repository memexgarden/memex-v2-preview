import { Effect } from "effect";
import type {
  BackgroundWorkerLockServiceInterface,
  ExclusiveRunResult,
} from "../types";

export type { BackgroundWorkerLockServiceInterface, ExclusiveRunResult };

export type AdvisoryLockClient = {
  connect(): Promise<unknown>;
  query(
    sql: string,
    values?: unknown[],
  ): Promise<{ rows: Array<Record<string, unknown>> }>;
  end(): Promise<void>;
  on(event: "error", listener: (error: Error) => void): unknown;
};

/**
 * Starts a job after it acquires a Postgres session advisory lock. A replica
 * that finds the lock held skips the run. If the session ends during the job,
 * Postgres releases the lock and the job can continue.
 */
export class BackgroundWorkerLockService implements BackgroundWorkerLockServiceInterface {
  constructor(
    private readonly deps: { createClient: () => AdvisoryLockClient },
  ) {}

  runExclusiveEffect<Result>(params: {
    lockName: string;
    onClientError: (error: Error) => void;
    job: () => Effect.Effect<Result, unknown>;
  }): Effect.Effect<ExclusiveRunResult<Result>, unknown> {
    return Effect.scoped(
      Effect.gen({ self: this }, function* () {
        const client = yield* Effect.acquireRelease(
          Effect.sync(() => {
            const acquiredClient = this.deps.createClient();
            acquiredClient.on("error", params.onClientError);
            return acquiredClient;
          }),
          (acquiredClient) =>
            // Ending the session releases its advisory lock on completion or interruption.
            Effect.tryPromise({
              try: () => acquiredClient.end(),
              catch: (error) =>
                error instanceof Error ? error : new Error(String(error)),
            }).pipe(
              Effect.catch((error) =>
                Effect.sync(() => {
                  params.onClientError(error);
                }),
              ),
            ),
        );
        yield* Effect.tryPromise({
          try: () => client.connect(),
          catch: (error) => error,
        });
        const { rows } = yield* Effect.tryPromise({
          try: () =>
            client.query(
              "select pg_try_advisory_lock(hashtext($1)) as acquired",
              [params.lockName],
            ),
          catch: (error) => error,
        });
        if (rows[0]?.acquired !== true) {
          return { acquired: false } as const;
        }
        const result = yield* params.job();
        return { acquired: true, result } as const;
      }),
    );
  }

  async runExclusive<Result>(params: {
    lockName: string;
    onClientError: (error: Error) => void;
    job: () => Promise<Result>;
  }): Promise<ExclusiveRunResult<Result>> {
    const client = this.deps.createClient();
    client.on("error", params.onClientError);
    try {
      await client.connect();
      const { rows } = await client.query(
        "select pg_try_advisory_lock(hashtext($1)) as acquired",
        [params.lockName],
      );
      if (rows[0]?.acquired !== true) {
        return { acquired: false };
      }
      return { acquired: true, result: await params.job() };
    } finally {
      // Ending the session releases its advisory lock.
      await client
        .end()
        .catch((error: unknown) =>
          params.onClientError(
            error instanceof Error ? error : new Error(String(error)),
          ),
        );
    }
  }
}
