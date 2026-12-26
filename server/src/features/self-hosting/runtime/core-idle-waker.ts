import { Effect } from "effect";
import { attempt, attemptSync } from "../../core/utils/attempt";
import { parseIdleSleepMinutes } from "@app/common/features/core/utils/runtime-idle-sleep";
import { backendLogger } from "../../core/live/backend-logger";
import { createConsoleLogger } from "../../core/live/create-console-logger";
import { captureBackendSentryException } from "../../core/errors/process-error-handler";
import {
  nextScheduleSlotMs,
  startIdleWaker,
  type IdleWakerHandle,
  type IdleWakerSchedule,
  type IdleWakerStartupCheck,
} from "./idle-waker";
import {
  startCoreIdleRestart as startIdleRestart,
  type CoreIdleRestartHandle,
  type CoreIdleRestartOptions,
} from "./idle-restart";

const DEFAULT_WORKERS_PORT = 8082;
const X_SYNC_SWEEP_INTERVAL_MS = 15 * 60_000;

/**
 * A restart must not overlap a scheduled wake: core is down for a few seconds
 * while it restarts, and a wake that is still in flight when core exits is
 * dropped. The window covers the restart before the slot, and the check and the
 * wake request after it.
 */
const SCHEDULED_WAKE_GUARD_BEFORE_MS = 60_000;
const SCHEDULED_WAKE_GUARD_AFTER_MS = 30_000;

/**
 * The work an X sync sweep would do now, as `XSyncLogic.sweep` finds it:
 * connections `claim_due_x_sync_connections` would claim, plus those
 * `listConnectionsToPause` and `listPausedConnections` return.
 */
const X_SYNC_SWEEP_DUE_SQL = `
select exists (
    select 1
    from public.x_sync_connections connections
    where connections.enabled = true
      and (
        (
            connections.paused_at is null
            and connections.last_active_at >= now() - interval '24 hours'
            and connections.last_memex_active_at >= now() - interval '30 days'
            and (
                connections.last_daily_check_on is null
                or connections.last_daily_check_on < (now() at time zone 'utc')::date
            )
            and (
                connections.status <> 'syncing'
                or connections.lease_expires_at is null
                or connections.lease_expires_at <= now()
            )
        )
        or (
            connections.paused_at is null
            and connections.last_memex_active_at < now() - interval '30 days'
        )
        or (
            connections.paused_at is not null
            and connections.last_memex_active_at > connections.paused_at
        )
      )
) as has_due_x_sync
`.trim();

// Work that a stopped worker left. Each runner continues it on start, within
// the same 24 hours.
const UNFINISHED_NAMED_ENTITIES_SQL = `
select exists (
    select 1
    from public.named_entity_indexing_jobs
    where status in (
            'pending_extraction', 'extracting', 'pending_resolution', 'resolving'
        )
      and updated_at >= now() - interval '24 hours'
) as has_unfinished_named_entities
`.trim();

const UNFINISHED_PDF_INGESTION_SQL = `
select exists (
    select 1
    from public.pdf_ingestion_jobs
    where status in ('pending', 'running')
      and updated_at >= now() - interval '24 hours'
) as has_unfinished_pdf_ingestion
`.trim();

const UNFINISHED_WORKER_REQUESTS_SQL = `
select exists (
    select 1
    from public.content_processing_requests
    where overall_status in ('queued', 'running')
      and updated_at >= now() - interval '24 hours'
      and (
          source in ('media-transcription', 'auto-tagging-backfill')
          or (
              source = 'save-content-bulk-import-item'
              and fetch_status in ('pending', 'running')
          )
      )
) as has_unfinished_worker_requests
`.trim();

// The saves that `ContentProcessingRecoveryLogic` continues in core.
const INTERRUPTED_SAVES_EXISTS_SQL = `
exists (
    select 1
    from public.content_processing_requests
    where overall_status = 'running'
      and updated_at >= now() - interval '24 hours'
      and source not in (
          'media-transcription', 'auto-tagging-backfill', 'save-content-bulk-import'
      )
      and source not like 'memex-v1-%'
      and (
          source <> 'save-content-bulk-import-item'
          or fetch_status not in ('pending', 'running')
      )
)
`.trim();

/**
 * A chat has no record of an interrupted index run, so its last change decides.
 * The idle restart comes only after a full idle period, so a chat that changed
 * within that period belongs to a process that crashed. When the database has
 * just started too, the whole server was down, and all chats of the last day
 * count. Without this limit each idle restart would load the functions again.
 */
const interruptedChatsExistSql = (idleMinutes: number) =>
  `
exists (
    select 1
    from memex.last_chat_change_at() as chats(changed_at)
    where chats.changed_at >= now() - interval '24 hours'
      and (
          chats.changed_at >= now() - interval '${idleMinutes} minutes'
          or pg_postmaster_start_time() >= now() - interval '${idleMinutes} minutes'
      )
)
`.trim();

const PENDING_SEARCH_CHUNK_EMBEDDINGS_EXISTS_SQL = `
exists (
    select 1
    from public.content_search_chunks
    where embedding_status = 'pending'
      and (model_version is null or embedding_updated_at is null)
)
`.trim();

function areContentEmbeddingsDisabledInEnv(env: NodeJS.ProcessEnv): boolean {
  const value = env.DISABLE_CONTENT_EMBEDDINGS?.trim().toLowerCase();
  return value === "true" || value === "1" || value === "yes";
}

/**
 * Checked once when core starts, because a crash or a stop can leave work that
 * no later call names. A clean start wakes nothing and loads no functions.
 */
export function buildCoreIdleWakerStartupChecks(
  env: NodeJS.ProcessEnv,
  idleMinutes: number,
  resumeInterruptedSaves: () => Promise<void>,
): IdleWakerStartupCheck[] {
  const interruptedWork = [
    INTERRUPTED_SAVES_EXISTS_SQL,
    interruptedChatsExistSql(idleMinutes),
  ];
  if (!areContentEmbeddingsDisabledInEnv(env)) {
    interruptedWork.push(PENDING_SEARCH_CHUNK_EMBEDDINGS_EXISTS_SQL);
  }
  return [
    {
      name: "interrupted-saves",
      onlyIfSql: `select (${interruptedWork.join(" or ")}) as has_interrupted_saves`,
      resume: resumeInterruptedSaves,
    },
    {
      name: "named-entities-unfinished",
      onlyIfSql: UNFINISHED_NAMED_ENTITIES_SQL,
    },
    {
      name: "pdf-ingestion-unfinished",
      onlyIfSql: UNFINISHED_PDF_INGESTION_SQL,
    },
    {
      name: "worker-requests-unfinished",
      onlyIfSql: UNFINISHED_WORKER_REQUESTS_SQL,
    },
    { name: "x-sync-sweep-due", onlyIfSql: X_SYNC_SWEEP_DUE_SQL },
  ];
}

/** The only schedule that wakes the workers. It wakes them only for due work. */
export function buildCoreIdleWakerSchedules(): IdleWakerSchedule[] {
  return [
    {
      name: "x-sync-sweep",
      intervalMs: X_SYNC_SWEEP_INTERVAL_MS,
      onlyIfSql: X_SYNC_SWEEP_DUE_SQL,
    },
  ];
}

export function resolveWorkersWakeUrl(
  env: NodeJS.ProcessEnv = process.env,
): string {
  const rawOrigin = env.BACKGROUND_WORKERS_URL?.trim();
  if (rawOrigin) {
    const normalized = rawOrigin.replace(/\/+$/, "");
    return normalized.endsWith("/ping") ? normalized : `${normalized}/ping`;
  }
  const rawPort = env.MEMEX_WORKERS_PORT?.trim();
  const parsedPort = rawPort ? Number.parseInt(rawPort, 10) : Number.NaN;
  const port =
    Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535
      ? parsedPort
      : DEFAULT_WORKERS_PORT;
  return `http://127.0.0.1:${port}/ping`;
}

export function isCoreScheduledWakeNear(nowMs = Date.now()): boolean {
  const isNear = (slotMs: number) =>
    slotMs - SCHEDULED_WAKE_GUARD_BEFORE_MS <= nowMs &&
    nowMs <= slotMs + SCHEDULED_WAKE_GUARD_AFTER_MS;
  for (const schedule of buildCoreIdleWakerSchedules()) {
    const nextSlotMs = nextScheduleSlotMs(schedule.intervalMs, nowMs);
    if (isNear(nextSlotMs) || isNear(nextSlotMs - schedule.intervalMs)) {
      return true;
    }
  }
  return false;
}

/**
 * Core's idle restart (bundled with the idle waker into
 * `runtime/core-idle-waker.js`, which core.mjs loads). It waits while a
 * restart would overlap a scheduled wake.
 */
export function startCoreIdleRestart(
  options: Omit<CoreIdleRestartOptions, "isScheduledWakeNear">,
): CoreIdleRestartHandle | null {
  return startIdleRestart({
    ...options,
    isScheduledWakeNear: () => isCoreScheduledWakeNear(),
  });
}

/** Each check opens its own connection, so an idle core holds none. */
function createDueCheck(connectionString: string) {
  return (sql: string): Effect.Effect<boolean, unknown> =>
    Effect.gen(function* () {
      const { Client } = yield* attempt(() => import("pg"));
      return yield* Effect.acquireUseRelease(
        attemptSync(() => {
          const client = new Client({
            connectionString,
            application_name: "memex-idle-waker",
            connectionTimeoutMillis: 10_000,
            query_timeout: 10_000,
          });
          // The query that runs rejects with the same connection error.
          client.on("error", () => undefined);
          return client;
        }),
        (client) =>
          Effect.gen(function* () {
            yield* attempt(() => client.connect());
            const { rows } = yield* attempt(() =>
              client.query<Record<string, unknown>>(sql),
            );
            return rows[0] ? Object.values(rows[0])[0] === true : false;
          }),
        // A database that hangs must not hold the stop of core.
        (client) =>
          Effect.sync(() => {
            void client.end().catch(() => undefined);
          }),
      );
    });
}

/** Returns null when idle sleep is off or the database address is missing. */
export function startCoreIdleWaker(
  env: NodeJS.ProcessEnv,
  options: { resumeInterruptedSaves: () => Promise<void> },
): IdleWakerHandle | null {
  const idleMinutes = parseIdleSleepMinutes(env.MEMEX_IDLE_SLEEP_MINUTES);
  if (idleMinutes === null) return null;

  const connectionString = env.MEMEX_DATABASE_URL?.trim() || "";
  if (!connectionString) {
    backendLogger.warn(
      "[core:idle-waker] MEMEX_IDLE_SLEEP_MINUTES is enabled but MEMEX_DATABASE_URL is missing; idle waker not started",
    );
    return null;
  }

  return startIdleWaker({
    logger: createConsoleLogger(),
    workersWakeUrl: resolveWorkersWakeUrl(env),
    schedules: buildCoreIdleWakerSchedules(),
    startupChecks: buildCoreIdleWakerStartupChecks(
      env,
      idleMinutes,
      options.resumeInterruptedSaves,
    ),
    isDue: createDueCheck(connectionString),
    captureError: captureBackendSentryException,
  });
}
