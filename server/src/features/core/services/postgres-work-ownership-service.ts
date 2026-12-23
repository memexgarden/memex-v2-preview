import { Effect, Semaphore } from "effect";
import type { OwnedWorkResult, WorkOwnershipServiceInterface } from "./types";

export type WorkOwnershipClient = {
  connect(): Promise<unknown>;
  query(
    sql: string,
    values?: unknown[],
  ): Promise<{ rows: Array<Record<string, unknown>> }>;
  end(): Promise<void>;
  on(event: "error", listener: (error: Error) => void): unknown;
};

type LockMode = "shared" | "exclusive";
type HeldKey = { holders: number; mode: LockMode; locked: boolean };

const LOCK_SQL = {
  shared:
    "select pg_try_advisory_lock_shared(hashtextextended($1, 0)) as acquired",
  exclusive: "select pg_try_advisory_lock(hashtextextended($1, 0)) as acquired",
};
const WAIT_SQL = "select pg_advisory_lock(hashtextextended($1, 0))";
const UNLOCK_SQL = {
  shared: "select pg_advisory_unlock_shared(hashtextextended($1, 0))",
  exclusive: "select pg_advisory_unlock(hashtextextended($1, 0))",
};
const DEFAULT_IDLE_CLOSE_MS = 30_000;

/**
 * Marks work as live with advisory locks on one database session per process.
 * Postgres drops the locks when the process dies, so recovery can tell
 * interrupted work from work that another process still does, without leases.
 */
export class PostgresWorkOwnershipService implements WorkOwnershipServiceInterface {
  private readonly held = new Map<string, HeldKey>();
  private readonly mutex = Semaphore.makeUnsafe(1);
  // One waiting session at a time, however many items a stopping process holds.
  private readonly waiting = Semaphore.makeUnsafe(1);
  private client: WorkOwnershipClient | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly deps: {
      createClient: () => Promise<WorkOwnershipClient>;
      onError: (error: unknown) => void;
      idleCloseMs?: number;
    },
  ) {}

  hold<A, E, R>(
    key: string,
    work: Effect.Effect<A, E, R>,
  ): Effect.Effect<A, E, R> {
    return Effect.acquireUseRelease(
      // The lock only prevents a duplicate resume. Losing it must not lose the
      // user's work, so report the failure and do the work.
      this.acquire(key, "shared").pipe(
        Effect.catch((error) =>
          Effect.sync(() => {
            this.deps.onError(error);
          }),
        ),
      ),
      () => work,
      () => this.release(key),
    );
  }

  runIfFree<A, E, R>(
    key: string,
    work: Effect.Effect<A, E, R>,
  ): Effect.Effect<OwnedWorkResult<A>, unknown, R> {
    return Effect.suspend((): Effect.Effect<OwnedWorkResult<A>, unknown, R> => {
      if (this.held.has(key)) return Effect.succeed({ acquired: false });
      return Effect.acquireUseRelease(
        this.acquire(key, "exclusive").pipe(
          Effect.tapError(() => this.release(key)),
        ),
        (acquired): Effect.Effect<OwnedWorkResult<A>, E, R> =>
          acquired
            ? Effect.map(work, (result) => ({ acquired: true, result }))
            : Effect.succeed({ acquired: false }),
        () => this.release(key),
      );
    });
  }

  waitUntilFree(key: string): Effect.Effect<void, unknown> {
    // The shared session cannot wait: it would block every other lock.
    const session = Effect.tryPromise({
      try: () => this.deps.createClient(),
      catch: (error) => error,
    });
    return this.waiting.withPermit(
      Effect.acquireUseRelease(
        session,
        (client) =>
          Effect.tryPromise({
            try: async () => {
              client.on("error", this.deps.onError);
              await client.connect();
              await client.query(WAIT_SQL, [key]);
            },
            catch: (error) => error,
          }),
        // Ending the session releases the lock and cancels a wait.
        (client) =>
          Effect.sync(() => {
            void client.end().catch(this.deps.onError);
          }),
      ),
    );
  }

  private acquire(
    key: string,
    mode: LockMode,
  ): Effect.Effect<boolean, unknown> {
    return Effect.suspend(() => {
      const existing = this.held.get(key);
      if (existing) {
        existing.holders += 1;
        return Effect.succeed(existing.locked);
      }
      const entry: HeldKey = { holders: 1, mode, locked: false };
      this.held.set(key, entry);
      return this.mutex.withPermit(
        Effect.tryPromise({
          try: async () => {
            const client = await this.getClient();
            entry.locked = await this.lock(client, key, mode);
            return entry.locked;
          },
          catch: (error) => error,
        }),
      );
    });
  }

  private release(key: string): Effect.Effect<void> {
    return Effect.suspend(() => {
      const entry = this.held.get(key);
      if (!entry) return Effect.void;
      entry.holders -= 1;
      if (entry.holders > 0) return Effect.void;
      this.held.delete(key);
      return this.mutex
        .withPermit(
          Effect.tryPromise({
            try: async () => {
              if (entry.locked && this.client) {
                await this.client.query(UNLOCK_SQL[entry.mode], [key]);
              }
              this.scheduleIdleClose();
            },
            catch: (error) => error,
          }),
        )
        .pipe(
          Effect.catch((error) =>
            Effect.sync(() => {
              this.dropClient(error);
            }),
          ),
        );
    });
  }

  private async lock(
    client: WorkOwnershipClient,
    key: string,
    mode: LockMode,
  ): Promise<boolean> {
    const { rows } = await client.query(LOCK_SQL[mode], [key]);
    return rows[0]?.acquired === true;
  }

  private async getClient(): Promise<WorkOwnershipClient> {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    if (this.client) return this.client;
    const client = await this.deps.createClient();
    client.on("error", (error) => {
      if (this.client === client) this.dropClient(error);
      else this.deps.onError(error);
    });
    await client.connect();
    this.client = client;
    // A new session starts without the locks of the lost one.
    for (const [key, entry] of this.held) {
      if (entry.locked) entry.locked = await this.lock(client, key, entry.mode);
    }
    return client;
  }

  private dropClient(error: unknown): void {
    const client = this.client;
    this.client = null;
    this.deps.onError(error);
    void client?.end().catch(this.deps.onError);
  }

  private scheduleIdleClose(): void {
    if (this.held.size > 0 || !this.client || this.idleTimer) return;
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null;
      if (this.held.size > 0) return;
      const client = this.client;
      this.client = null;
      void client?.end().catch(this.deps.onError);
    }, this.deps.idleCloseMs ?? DEFAULT_IDLE_CLOSE_MS);
    this.idleTimer.unref?.();
  }
}
