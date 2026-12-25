import { Effect } from "effect";
import type { Client } from "pg";

// The backend scripts' ambient pg declaration exposes Client only.
export type DirectPgClient = Pick<Client, "query"> & {
  release(discard?: boolean): void;
};
export type DirectPgPool = {
  connect(): Promise<DirectPgClient>;
  on(event: "error", listener: (error: Error) => void): DirectPgPool;
  on(
    event: "connect",
    listener: (client: Pick<Client, "on">) => void,
  ): DirectPgPool;
};

/** One pool per process, shared by search and auth session checks. */
const poolKey = Symbol.for("memex.searchPgDirectPool");
const pools = globalThis as typeof globalThis & { [poolKey]?: DirectPgPool };

export function directDatabaseUrl(): string | undefined {
  if (
    typeof process === "undefined" ||
    Boolean(process.versions?.bun) ||
    !process.versions?.node
  ) {
    return undefined;
  }
  return process.env.MEMEX_DIRECT_DATABASE_URL?.trim();
}

const DIRECT_PG_STATEMENT_TIMEOUT_MS = 60_000;
const DIRECT_PG_LOCK_TIMEOUT_MS = 10_000;
const DIRECT_PG_IDLE_IN_TX_TIMEOUT_MS = 30_000;
const DIRECT_PG_QUERY_TIMEOUT_MS = 65_000;
const DIRECT_PG_IDLE_SLEEP_TIMEOUT_MS = 30_000;

function isIdleSleepEnabled(): boolean {
  const raw = process.env.MEMEX_IDLE_SLEEP_MINUTES?.trim();
  if (!raw || !/^\d+$/.test(raw)) return false;
  const minutes = Number(raw);
  return Number.isSafeInteger(minutes) && minutes > 0;
}

function readPoolConfig() {
  const connectionString = directDatabaseUrl();
  if (!connectionString) throw new Error("Direct database URL is missing");
  const max = Number(process.env.SEARCH_PG_POOL_MAX ?? 10);
  if (!Number.isSafeInteger(max) || max < 1)
    throw new Error("Invalid SEARCH_PG_POOL_MAX");

  const idleSleepEnabled = isIdleSleepEnabled();
  return {
    connectionString, // Honor the URL's sslmode and pg's PGSSLMODE default.
    max,
    idleTimeoutMillis: idleSleepEnabled
      ? DIRECT_PG_IDLE_SLEEP_TIMEOUT_MS
      : 30_000,
    ...(idleSleepEnabled ? { min: 0, allowExitOnIdle: true } : {}),
    connectionTimeoutMillis: 5_000,
    keepAlive: true,
    statement_timeout: DIRECT_PG_STATEMENT_TIMEOUT_MS,
    lock_timeout: DIRECT_PG_LOCK_TIMEOUT_MS,
    idle_in_transaction_session_timeout: DIRECT_PG_IDLE_IN_TX_TIMEOUT_MS,
    query_timeout: DIRECT_PG_QUERY_TIMEOUT_MS,
  };
}

export function getDirectPgPool(
  onPoolError: (error: Error) => void,
): Effect.Effect<DirectPgPool, unknown> {
  return Effect.gen(function* () {
    if (pools[poolKey]) return pools[poolKey];
    const config = yield* Effect.try({
      try: readPoolConfig,
      catch: (error) => error,
    });
    // A literal lazy import lets the Railway packager include the driver.
    const pg = yield* Effect.tryPromise({
      try: () => import("pg"),
      catch: (error) => error,
    });
    if (!("Pool" in pg) || typeof pg.Pool !== "function")
      return yield* Effect.fail(
        new Error("The pg driver does not export Pool"),
      );
    const Pool = pg.Pool as new (options: typeof config) => DirectPgPool;
    // Recheck after the import in case another request initialized the pool.
    return (pools[poolKey] ??= new Pool(config)
      .on("error", onPoolError)
      // The pool listens only to idle connections. Without this listener, a
      // connection that breaks during a read stops the process. The read
      // reports the failure.
      .on("connect", (client) => client.on("error", () => {})));
  });
}
