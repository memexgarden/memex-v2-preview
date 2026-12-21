import { backendLogger } from './backend-logger'
import { ConsoleLoggerService } from '@app/common/features/core/services/console-logger-service'
import { parseIdleSleepMinutes } from '@app/common/utils/runtime-idle-sleep'
import {
    IDLE_WAKER_WORKER_CHANNELS,
    nextScheduleSlotMs,
    startIdleWaker,
    type IdleWakerHandle,
    type IdleWakerSchedule,
    type IdleWakerStartupCheck,
} from '../../features/self-hosting/idle-waker'
import {
    startCoreIdleRestart as startIdleRestart,
    type CoreIdleRestartHandle,
    type CoreIdleRestartOptions,
} from './idle-restart'
import { captureBackendSentryException } from './process-error-handler'

const DEFAULT_DEBOUNCE_MS = 2_000
const DEFAULT_WAKE_TIMEOUT_MS = 15_000
const DEFAULT_WORKERS_PORT = 8082
const DEFAULT_PROVIDER_RUNTIME_PORT = 18084

const X_SYNC_SWEEP_INTERVAL_MS = 15 * 60_000

const DAILY_MODEL_CATALOG_REFRESH_UTC = { hour: 3, minute: 0 }
const DAILY_PROVIDER_MODEL_CATALOG_REFRESH_UTC = { hour: 3, minute: 5 }

export type CoreIdleWakerDailySchedule = {
    name: string
    utcHour: number
    utcMinute: number
    target: 'workers' | 'provider-runtime'
}

export const CORE_IDLE_WAKER_DAILY_SCHEDULES: readonly CoreIdleWakerDailySchedule[] =
    [
        {
            name: 'model-catalog-refresh',
            utcHour: DAILY_MODEL_CATALOG_REFRESH_UTC.hour,
            utcMinute: DAILY_MODEL_CATALOG_REFRESH_UTC.minute,
            target: 'workers',
        },
        {
            name: 'provider-runtime-model-catalog-refresh',
            utcHour: DAILY_PROVIDER_MODEL_CATALOG_REFRESH_UTC.hour,
            utcMinute: DAILY_PROVIDER_MODEL_CATALOG_REFRESH_UTC.minute,
            target: 'provider-runtime',
        },
    ]

const X_SYNC_SWEEP_ONLY_IF_SQL =
    'select exists (select 1 from public.x_sync_connections where enabled = true)'

/**
 * A restart must not overlap a scheduled wake: core is down for a few seconds
 * while it restarts, and a wake that is still debounced or in flight when core
 * exits is dropped. The window covers the restart before the slot and the
 * debounce, the `onlyIfSql` check and the wake request after it.
 */
const SCHEDULED_WAKE_GUARD_BEFORE_MS = 60_000
const SCHEDULED_WAKE_GUARD_AFTER_MS = 30_000
const DAY_MS = 24 * 60 * 60_000

/**
 * The work an X sync sweep would do now, as `XSyncLogic.sweep` finds it:
 * connections `claim_due_x_sync_connections` would claim, plus those
 * `listConnectionsToPause` and `listPausedConnections` return.
 */
const X_SYNC_SWEEP_DUE_SQL = `
select exists (
    select 1
    from public.x_sync_connections connections
    where (
            connections.enabled = true
            and connections.paused_at is null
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
) as has_due_x_sync
`.trim()

/**
 * Pending work for each NOTIFY channel the waker listens on, written as the
 * candidate conditions of the claim each runner drains on start. A NOTIFY
 * sent while core is down (its restart, a crash, a stop) is lost; these find
 * the work it announced. The stale-claim intervals are the claims' defaults.
 */
// named_entity_extraction_jobs: public.claim_named_entity_extraction_jobs
const PENDING_NAMED_ENTITY_EXTRACTION_SQL = `
select exists (
    select 1
    from public.named_entity_indexing_jobs jobs
    where (
            jobs.status = 'pending_extraction'
            and coalesce(jobs.next_retry_at, to_timestamp(0)) <= now()
        )
        or (
            jobs.status = 'extracting'
            and jobs.updated_at < now() - interval '20 minutes'
        )
) as has_pending_extraction
`.trim()

// named_entity_resolution_jobs: public.claim_named_entity_resolution_job
const PENDING_NAMED_ENTITY_RESOLUTION_SQL = `
select (
    not exists (
        select 1
        from public.named_entity_indexing_jobs jobs
        where jobs.status = 'resolving'
          and jobs.updated_at >= now() - interval '20 minutes'
    )
    and exists (
        select 1
        from public.named_entity_indexing_jobs jobs
        where jobs.status = 'pending_resolution'
           or (
               jobs.status = 'resolving'
               and jobs.updated_at < now() - interval '20 minutes'
           )
    )
) as has_pending_resolution
`.trim()

// pdf_ingestion_pending: public.claim_pdf_ingestion_jobs
const PENDING_PDF_INGESTION_SQL = `
select exists (
    select 1
    from public.pdf_ingestion_jobs j
    where j.status = 'pending'
       or (
           j.status = 'running'
           and j.updated_at < now() - interval '20 minutes'
           and not exists (
               select 1
               from public.pdf_ingestion_page_jobs pj
               where pj.ingestion_job_id = j.id
           )
       )
) as has_pending_pdf_ingestion
`.trim()

// memex_chat_thread_indexing: public.claim_chat_thread_indexing_jobs
const PENDING_CHAT_THREAD_INDEXING_SQL = `
select exists (
    select 1
    from public.chat_thread_indexing_queue q
    where q.revision > q.indexed_revision
      and q.available_at <= now()
      and (q.claim_id is null or q.lease_expires_at <= now())
) as has_pending_chat_thread_indexing
`.trim()

const UNFINISHED_CONTENT_INDEXING_REQUESTS_EXISTS_SQL = `
exists (
    select 1
    from public.content_processing_requests
    where overall_status = 'running'
      and updated_at >= now() - interval '24 hours'
      and source <> 'media-transcription'
      and source not like 'memex-v1-%'
      and content_entity_id is not null
      and (
          indexing_status = 'running'
          or (
              fetch_status = 'completed'
              and enrichment_status in ('completed', 'skipped')
              and indexing_status = 'pending'
          )
      )
)
`.trim()

const PENDING_SEARCH_CHUNK_EMBEDDINGS_EXISTS_SQL = `
exists (
    select 1
    from public.content_search_chunks
    where embedding_status = 'pending'
      and (model_version is null or embedding_updated_at is null)
)
`.trim()

function areContentEmbeddingsDisabledInEnv(env: NodeJS.ProcessEnv): boolean {
    const value = env.DISABLE_CONTENT_EMBEDDINGS?.trim().toLowerCase()
    return value === 'true' || value === '1' || value === 'yes'
}

/**
 * One-shot startup checks passed to `startIdleWaker`.
 *
 * When idle sleep is enabled, workers start on demand behind socket activation.
 * Checking once on core start wakes workers if a prior restart or crash left
 * interrupted content indexing or pending chunk embeddings behind, if a NOTIFY
 * the waker missed while core was down announced work that is still pending,
 * or if an X sync sweep has work that a sweep missed meanwhile would have
 * done, without waking workers on a clean idle boot.
 *
 * `ai_runtime_connection_connected` has no check: its runner acts only on the
 * notification's user id, and a worker that starts finds nothing to resume.
 */
export function buildCoreIdleWakerStartupChecks(
    env: NodeJS.ProcessEnv = process.env,
): IdleWakerStartupCheck[] {
    const onlyIfSql = areContentEmbeddingsDisabledInEnv(env)
        ? `select (${UNFINISHED_CONTENT_INDEXING_REQUESTS_EXISTS_SQL}) as has_unfinished_indexing`
        : `select ((${UNFINISHED_CONTENT_INDEXING_REQUESTS_EXISTS_SQL}) or (${PENDING_SEARCH_CHUNK_EMBEDDINGS_EXISTS_SQL})) as has_unfinished_indexing`
    return [
        {
            name: 'content-indexing-resume',
            onlyIfSql,
        },
        {
            name: 'named-entity-extraction-pending',
            onlyIfSql: PENDING_NAMED_ENTITY_EXTRACTION_SQL,
        },
        {
            name: 'named-entity-resolution-pending',
            onlyIfSql: PENDING_NAMED_ENTITY_RESOLUTION_SQL,
        },
        {
            name: 'pdf-ingestion-pending',
            onlyIfSql: PENDING_PDF_INGESTION_SQL,
        },
        {
            name: 'chat-thread-indexing-pending',
            onlyIfSql: PENDING_CHAT_THREAD_INDEXING_SQL,
        },
        {
            name: 'x-sync-sweep-due',
            onlyIfSql: X_SYNC_SWEEP_DUE_SQL,
        },
    ]
}

/**
 * Periodic worker schedules passed to `startIdleWaker`.
 *
 * Short poll/fallback sweeps (5 s / 30 s / 60 s) are intentionally excluded
 * because workers drain all pending work immediately on start and NOTIFY
 * channels wake workers on new work. Only long-interval cron-like sweeps live
 * here (plus the daily UTC wall-clock schedules in `CORE_IDLE_WAKER_DAILY_SCHEDULES`):
 * - `x-sync-sweep`: every 15 min (`900_000` ms) on the wall-clock quarter
 *   hours, guarded by `onlyIfSql` so it only wakes workers when an enabled X
 *   sync connection exists
 */
export function buildCoreIdleWakerSchedules(): IdleWakerSchedule[] {
    return [
        {
            name: 'x-sync-sweep',
            intervalMs: X_SYNC_SWEEP_INTERVAL_MS,
            onlyIfSql: X_SYNC_SWEEP_ONLY_IF_SQL,
        },
    ]
}

export function resolveWorkersWakeUrl(
    env: NodeJS.ProcessEnv = process.env,
): string {
    const rawOrigin = env.BACKGROUND_WORKERS_URL?.trim()
    if (rawOrigin) {
        const normalized = rawOrigin.replace(/\/+$/, '')
        return normalized.endsWith('/ping') ? normalized : `${normalized}/ping`
    }
    const rawPort = env.MEMEX_WORKERS_PORT?.trim()
    const parsedPort = rawPort ? Number.parseInt(rawPort, 10) : Number.NaN
    const port =
        Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535
            ? parsedPort
            : DEFAULT_WORKERS_PORT
    return `http://127.0.0.1:${port}/ping`
}

export function resolveProviderRuntimeWakeUrl(
    env: NodeJS.ProcessEnv = process.env,
): string {
    const rawOrigin = env.PROVIDER_RUNTIME_URL?.trim()
    if (rawOrigin) {
        const normalized = rawOrigin.replace(/\/+$/, '')
        return normalized.endsWith('/health')
            ? normalized
            : `${normalized}/health`
    }
    const rawPort = env.MEMEX_PROVIDER_RUNTIME_PORT?.trim()
    const parsedPort = rawPort ? Number.parseInt(rawPort, 10) : Number.NaN
    const port =
        Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535
            ? parsedPort
            : DEFAULT_PROVIDER_RUNTIME_PORT
    return `http://127.0.0.1:${port}/health`
}

export function computeDelayUntilNextUtcTimeMs(
    utcHour: number,
    utcMinute: number,
    nowMs = Date.now(),
): number {
    const now = new Date(nowMs)
    const next = new Date(
        Date.UTC(
            now.getUTCFullYear(),
            now.getUTCMonth(),
            now.getUTCDate(),
            utcHour,
            utcMinute,
            0,
            0,
        ),
    )
    if (next.getTime() <= nowMs) {
        next.setUTCDate(next.getUTCDate() + 1)
    }
    return Math.max(1_000, next.getTime() - nowMs)
}

export function isCoreScheduledWakeNear(nowMs = Date.now()): boolean {
    const isNear = (slotMs: number) =>
        slotMs - SCHEDULED_WAKE_GUARD_BEFORE_MS <= nowMs &&
        nowMs <= slotMs + SCHEDULED_WAKE_GUARD_AFTER_MS
    for (const schedule of buildCoreIdleWakerSchedules()) {
        const nextSlotMs = nextScheduleSlotMs(schedule.intervalMs, nowMs)
        if (isNear(nextSlotMs) || isNear(nextSlotMs - schedule.intervalMs)) {
            return true
        }
    }
    for (const schedule of CORE_IDLE_WAKER_DAILY_SCHEDULES) {
        const nextSlotMs =
            nowMs +
            computeDelayUntilNextUtcTimeMs(
                schedule.utcHour,
                schedule.utcMinute,
                nowMs,
            )
        if (isNear(nextSlotMs) || isNear(nextSlotMs - DAY_MS)) {
            return true
        }
    }
    return false
}

/**
 * Core's idle restart (bundled with the idle waker into
 * `runtime/core-idle-waker.js`, which core.mjs loads). It waits while a
 * restart would overlap a scheduled wake.
 */
export function startCoreIdleRestart(
    options: Omit<CoreIdleRestartOptions, 'isScheduledWakeNear'>,
): CoreIdleRestartHandle | null {
    return startIdleRestart({
        ...options,
        isScheduledWakeNear: () => isCoreScheduledWakeNear(),
    })
}

function startDailyUtcWakeScheduler(params: {
    name: string
    url: string
    utcHour: number
    utcMinute: number
}): IdleWakerHandle {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    let activeAbort: AbortController | undefined
    let inFlight: Promise<void> | undefined

    const triggerWake = async () => {
        if (stopped) return
        const controller = new AbortController()
        activeAbort = controller
        const timeout = setTimeout(
            () => controller.abort(),
            DEFAULT_WAKE_TIMEOUT_MS,
        )
        timeout.unref?.()
        try {
            const response = await fetch(params.url, {
                method: 'GET',
                signal: controller.signal,
            })
            try {
                if (!response.ok) {
                    const snippet = await response
                        .text()
                        .then((text) => text.slice(0, 200))
                        .catch(() => '')
                    throw new Error(
                        `Daily wake GET ${params.url} (${params.name}) returned HTTP ${response.status}${snippet ? `: ${snippet}` : ''}`,
                    )
                }
            } finally {
                await response.body?.cancel().catch(() => undefined)
            }
        } catch (error) {
            if (stopped && controller.signal.aborted) return
            backendLogger.error('[core:idle-waker] daily wake failed', {
                name: params.name,
                error,
            })
            void captureBackendSentryException(error, {
                context: 'self-hosting:idle-waker:daily-wake',
                extras: {
                    schedule: params.name,
                    url: params.url,
                },
            })
        } finally {
            clearTimeout(timeout)
            if (activeAbort === controller) {
                activeAbort = undefined
            }
        }
    }

    const scheduleNext = () => {
        if (stopped) return
        const delayMs = computeDelayUntilNextUtcTimeMs(
            params.utcHour,
            params.utcMinute,
        )
        timer = setTimeout(() => {
            timer = undefined
            if (stopped) return
            inFlight = triggerWake().finally(() => {
                inFlight = undefined
                scheduleNext()
            })
        }, delayMs)
        timer.unref?.()
    }

    scheduleNext()

    return {
        async stop(): Promise<void> {
            stopped = true
            if (timer) {
                clearTimeout(timer)
                timer = undefined
            }
            activeAbort?.abort()
            await Promise.allSettled([inFlight ?? Promise.resolve()])
        },
    }
}

export function startCoreIdleWaker(
    env: NodeJS.ProcessEnv = process.env,
): IdleWakerHandle | null {
    const idleMinutes = parseIdleSleepMinutes(env.MEMEX_IDLE_SLEEP_MINUTES)
    if (idleMinutes === null) {
        return null
    }

    const connectionString = env.MEMEX_DATABASE_URL?.trim() || ''
    if (!connectionString) {
        backendLogger.warn(
            '[core:idle-waker] MEMEX_IDLE_SLEEP_MINUTES is enabled but MEMEX_DATABASE_URL is missing; idle waker not started',
        )
        return null
    }

    const workersWakeUrl = resolveWorkersWakeUrl(env)
    const providerRuntimeWakeUrl = resolveProviderRuntimeWakeUrl(env)
    const schedules = buildCoreIdleWakerSchedules()
    const startupChecks = buildCoreIdleWakerStartupChecks(env)

    const workerWaker = startIdleWaker({
        logger: new ConsoleLoggerService({ minLevel: 'info' }),
        connectionString,
        workersWakeUrl,
        channels: IDLE_WAKER_WORKER_CHANNELS,
        schedules,
        startupChecks,
        debounceMs: DEFAULT_DEBOUNCE_MS,
        captureError: (error, options) =>
            captureBackendSentryException(error, options),
    })

    const dailySchedulers = CORE_IDLE_WAKER_DAILY_SCHEDULES.map((schedule) =>
        startDailyUtcWakeScheduler({
            name: schedule.name,
            url:
                schedule.target === 'workers'
                    ? workersWakeUrl
                    : providerRuntimeWakeUrl,
            utcHour: schedule.utcHour,
            utcMinute: schedule.utcMinute,
        }),
    )

    return {
        async stop(): Promise<void> {
            await Promise.allSettled([
                workerWaker.stop(),
                ...dailySchedulers.map((scheduler) => scheduler.stop()),
            ])
        },
    }
}
