import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import type { Client } from 'pg'
import {
    validateChannels,
    validatePositiveFiniteNumber,
    validateSchedules,
    validateStartupChecks,
    validateWakeUrl,
} from './idle-waker-validation'

/**
 * Authoritative Postgres LISTEN channels emitted by SQL migrations whose
 * consumers live in `server/src/runtime/background-workers/runners/`.
 *
 * Excluded channels (not consumed by background workers):
 * - `pgrst`: PostgREST schema cache reload (`NOTIFY pgrst, 'reload schema'`).
 * - `memex_library_invalidation`: consumed by search/views cache invalidation
 *   (`server/src/features/search/logic/library-invalidation-listener.ts`).
 * - `content_processing_requests`: emitted in `20261217120000_baseline.sql`
 *   with no current LISTEN consumer in `background-workers/runners/`.
 */
export const IDLE_WAKER_WORKER_CHANNELS = [
    // Consumed by server/src/runtime/background-workers/runners/named-entity-indexing.ts
    'named_entity_extraction_jobs',
    // Consumed by server/src/runtime/background-workers/runners/named-entity-indexing.ts
    'named_entity_resolution_jobs',
    // Consumed by server/src/runtime/background-workers/runners/pdf-ingestion.ts
    'pdf_ingestion_pending',
    // Consumed by server/src/runtime/background-workers/runners/chat-thread-indexing.ts
    'memex_chat_thread_indexing',
    // Consumed by server/src/runtime/background-workers/runners/auto-tagging-backfill.ts
    'ai_runtime_connection_connected',
] as const

export type IdleWakerWorkerChannel = (typeof IDLE_WAKER_WORKER_CHANNELS)[number]

/**
 * The first wall-clock slot of a schedule after `nowMs`. Slots are the
 * multiples of `intervalMs` since the Unix epoch, so every process that hosts
 * the waker ticks at the same instants (for 15 minutes: :00, :15, :30, :45).
 */
export function nextScheduleSlotMs(intervalMs: number, nowMs: number): number {
    return (Math.floor(nowMs / intervalMs) + 1) * intervalMs
}

export type IdleWakerSchedule = {
    name: string
    /** Ticks fall on the wall-clock slots of `nextScheduleSlotMs`. */
    intervalMs: number
    /**
     * Optional SQL run on the waker's connection before a tick wakes workers.
     * The tick only wakes when the first column of the first row is `true`.
     * If the check fails, the error is reported and the tick wakes anyway so
     * the scheduled work is not skipped.
     */
    onlyIfSql?: string
}

export type IdleWakerStartupCheck = {
    name: string
    /**
     * Optional SQL run on the waker's connection once after the initial
     * Postgres connection succeeds. Wakes workers only when the first column
     * of the first row is `true`. If the check fails, the error is reported
     * and the check wakes anyway so recovery work is not skipped.
     */
    onlyIfSql?: string
}

export type IdleWakerCaptureErrorOptions = {
    context: string
    extras?: Record<string, string | number | boolean | null | undefined>
    fingerprint?: string[]
    tags?: Record<string, string>
}

export type IdleWakerCaptureError = (
    error: unknown,
    options: IdleWakerCaptureErrorOptions,
) => void | Promise<unknown>

export type StartIdleWakerOptions = {
    /** Postgres connection string used for the single LISTEN session. */
    connectionString: string
    /** HTTP(S) URL to GET when waking background workers (e.g. `http://127.0.0.1:4201/ping`). */
    workersWakeUrl: string
    /** Postgres LISTEN channels to subscribe to. Defaults to `IDLE_WAKER_WORKER_CHANNELS`. */
    channels?: readonly string[]
    /** Periodic schedules whose ticks trigger a debounced wake GET. */
    schedules?: readonly IdleWakerSchedule[]
    /** One-shot checks evaluated once after the initial Postgres connection succeeds. */
    startupChecks?: readonly IdleWakerStartupCheck[]
    /** Debounce window in milliseconds (default: 2000). */
    debounceMs?: number
    /** Logger for lifecycle and wake diagnostics. */
    logger: LoggerServiceInterface
    /** Error reporter (in backend code, pass `captureBackendSentryException`). */
    captureError: IdleWakerCaptureError
    /** Optional HTTP timeout for each wake GET in milliseconds (default: 15000). */
    wakeTimeoutMs?: number
    /** Optional Postgres `application_name` (default: `memex-idle-waker`). */
    applicationName?: string
    /** Initial LISTEN reconnect backoff in milliseconds (default: 1000). */
    initialBackoffMs?: number
    /** Maximum LISTEN reconnect backoff in milliseconds (default: 60000). */
    maxBackoffMs?: number
    /** Liveness probe interval (`SELECT 1`) in milliseconds (default: 30000; 0 disables). */
    probeIntervalMs?: number
    /** Optional custom `fetch` implementation (defaults to `globalThis.fetch`). */
    fetchImpl?: typeof fetch
}

export type IdleWakerHandle = {
    stop(): Promise<void>
}

type ListenConnection = {
    client?: Client
}

const DEFAULT_DEBOUNCE_MS = 2_000
const DEFAULT_WAKE_TIMEOUT_MS = 15_000
const DEFAULT_INITIAL_BACKOFF_MS = 1_000
const DEFAULT_MAX_BACKOFF_MS = 60_000
const DEFAULT_PROBE_INTERVAL_MS = 30_000
const DEFAULT_APPLICATION_NAME = 'memex-idle-waker'
const STARTUP_WAKE_MAX_RETRIES = 5
const STARTUP_WAKE_RETRY_DELAY_MS = 3_000

export function startIdleWaker(
    options: StartIdleWakerOptions,
): IdleWakerHandle {
    const connectionString = options.connectionString.trim()
    if (!connectionString) {
        throw new Error('Idle waker requires a non-empty connectionString')
    }
    const workersWakeUrl = validateWakeUrl(options.workersWakeUrl)
    const channels = validateChannels(
        options.channels ?? IDLE_WAKER_WORKER_CHANNELS,
    )
    const channelSet = new Set(channels)
    const schedules = validateSchedules(options.schedules ?? [])
    const startupChecks = validateStartupChecks(options.startupChecks ?? [])
    const debounceMs = validatePositiveFiniteNumber(
        options.debounceMs ?? DEFAULT_DEBOUNCE_MS,
        'debounceMs',
        true,
    )
    const wakeTimeoutMs = validatePositiveFiniteNumber(
        options.wakeTimeoutMs ?? DEFAULT_WAKE_TIMEOUT_MS,
        'wakeTimeoutMs',
    )
    const initialBackoffMs = validatePositiveFiniteNumber(
        options.initialBackoffMs ?? DEFAULT_INITIAL_BACKOFF_MS,
        'initialBackoffMs',
    )
    const maxBackoffMs = Math.max(
        initialBackoffMs,
        validatePositiveFiniteNumber(
            options.maxBackoffMs ?? DEFAULT_MAX_BACKOFF_MS,
            'maxBackoffMs',
        ),
    )
    const probeIntervalMs = validatePositiveFiniteNumber(
        options.probeIntervalMs ?? DEFAULT_PROBE_INTERVAL_MS,
        'probeIntervalMs',
        true,
    )
    const applicationName =
        options.applicationName?.trim() || DEFAULT_APPLICATION_NAME
    const { logger } = options
    const fetchImpl = options.fetchImpl ?? globalThis.fetch

    let stopped = false
    let activeConnection: ListenConnection | undefined
    let closing: Promise<void> = Promise.resolve()
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined
    let probeTimer: ReturnType<typeof setInterval> | undefined
    let backoffMs = initialBackoffMs

    let debounceTimer: ReturnType<typeof setTimeout> | undefined
    let startupWakeRetryTimer: ReturnType<typeof setTimeout> | undefined
    let startupWakeRetryCount = 0
    let startupChecksRan = false
    let wakeInFlight: Promise<void> | undefined
    let wakeAbortController: AbortController | undefined
    const pendingReasons = new Set<string>()
    const scheduleTimers = new Set<ReturnType<typeof setTimeout>>()

    function reportCapturedError(
        error: unknown,
        captureOptions: IdleWakerCaptureErrorOptions,
    ): void {
        void Promise.resolve()
            .then(() => options.captureError(error, captureOptions))
            .catch((captureError) => {
                logger.warn('[idle-waker] failed to report error', {
                    context: captureOptions.context,
                    error: captureError,
                })
            })
    }

    function scheduleDebouncedWake(reason: string): void {
        if (stopped) return
        pendingReasons.add(reason)
        if (debounceTimer || wakeInFlight) return
        debounceTimer = setTimeout(() => {
            debounceTimer = undefined
            void executeWake()
        }, debounceMs)
        debounceTimer.unref?.()
    }

    async function executeWake(): Promise<void> {
        if (stopped || wakeInFlight) return
        const reasons = [...pendingReasons]
        pendingReasons.clear()
        if (reasons.length === 0) return

        const controller = new AbortController()
        wakeAbortController = controller
        const timeout = setTimeout(() => controller.abort(), wakeTimeoutMs)
        timeout.unref?.()

        let succeeded = false
        const run = (async () => {
            try {
                const response = await fetchImpl(workersWakeUrl, {
                    method: 'GET',
                    signal: controller.signal,
                })
                try {
                    // Workers answer 503 while their runners are still
                    // starting; the process is up, so the wake worked.
                    if (!response.ok && response.status !== 503) {
                        const bodySnippet = await response
                            .text()
                            .then((text) => text.slice(0, 200))
                            .catch(() => '')
                        throw new Error(
                            `Workers wake GET ${workersWakeUrl} returned HTTP ${response.status}${bodySnippet ? `: ${bodySnippet}` : ''}`,
                        )
                    }
                    succeeded = true
                    startupWakeRetryCount = 0
                } finally {
                    await response.body?.cancel().catch(() => undefined)
                }
            } catch (error) {
                if (stopped && controller.signal.aborted) {
                    return
                }
                const startupReasons = reasons.filter((reason) =>
                    reason.startsWith('startup:'),
                )
                if (
                    startupReasons.length > 0 &&
                    !stopped &&
                    startupWakeRetryCount < STARTUP_WAKE_MAX_RETRIES
                ) {
                    startupWakeRetryCount += 1
                    logger.warn('[idle-waker] startup wake failed; retrying', {
                        startupReasons,
                        attempt: startupWakeRetryCount,
                        maxAttempts: STARTUP_WAKE_MAX_RETRIES,
                        retryDelayMs: STARTUP_WAKE_RETRY_DELAY_MS,
                        error,
                    })
                    if (!startupWakeRetryTimer) {
                        startupWakeRetryTimer = setTimeout(() => {
                            startupWakeRetryTimer = undefined
                            for (const reason of startupReasons) {
                                scheduleDebouncedWake(reason)
                            }
                        }, STARTUP_WAKE_RETRY_DELAY_MS)
                        startupWakeRetryTimer.unref?.()
                    }
                    return
                }
                logger.error('[idle-waker] wake request failed', {
                    reasons,
                    error,
                })
                reportCapturedError(error, {
                    context: 'self-hosting:idle-waker:wake',
                    extras: {
                        url: workersWakeUrl,
                        reasons: reasons.join(','),
                    },
                })
                // Do not retry in a tight loop: drop queued reasons from during
                // this failed attempt and wait for the next notify or schedule tick.
                pendingReasons.clear()
            } finally {
                clearTimeout(timeout)
                if (wakeAbortController === controller) {
                    wakeAbortController = undefined
                }
                wakeInFlight = undefined
                if (!stopped && succeeded && pendingReasons.size > 0) {
                    const nextReason = [...pendingReasons][0]
                    scheduleDebouncedWake(nextReason)
                }
            }
        })()

        wakeInFlight = run
        await run
    }

    function closeActiveConnection(): void {
        const client = activeConnection?.client
        activeConnection = undefined
        if (probeTimer) {
            clearInterval(probeTimer)
            probeTimer = undefined
        }
        if (client) {
            closing = client.end().catch((error) => {
                logger.warn(
                    '[idle-waker] failed to close Postgres LISTEN client',
                    { error },
                )
                reportCapturedError(error, {
                    context: 'self-hosting:idle-waker:listen-close',
                })
            })
        }
    }

    function handleDisconnect(
        connection: ListenConnection,
        error: unknown,
    ): void {
        if (stopped || activeConnection !== connection) return
        closeActiveConnection()
        const delayMs = backoffMs
        backoffMs = Math.min(maxBackoffMs, backoffMs * 2)
        logger.error(
            '[idle-waker] Postgres LISTEN disconnected; reconnecting',
            { reconnectDelayMs: delayMs, error },
        )
        reportCapturedError(error, {
            context: 'self-hosting:idle-waker:listen-disconnect',
            extras: {
                reconnectDelayMs: delayMs,
                channels: channels.join(','),
            },
        })
        reconnectTimer = setTimeout(() => {
            reconnectTimer = undefined
            ensureConnected()
        }, delayMs)
        reconnectTimer.unref?.()
    }

    async function connect(connection: ListenConnection): Promise<void> {
        await closing
        if (stopped || activeConnection !== connection) return

        const { Client: PgClient } = await import('pg')
        if (stopped || activeConnection !== connection) return

        const client = new PgClient({
            connectionString,
            application_name: applicationName,
            connectionTimeoutMillis: 10_000,
            query_timeout: 10_000,
            keepAlive: true,
            keepAliveInitialDelayMillis: 30_000,
        })
        connection.client = client

        client.on('error', (error: Error) =>
            handleDisconnect(connection, error),
        )
        client.on('end', () =>
            handleDisconnect(
                connection,
                new Error('Idle waker Postgres LISTEN connection ended'),
            ),
        )
        client.on('notification', (notification) => {
            if (stopped || activeConnection !== connection) return
            if (channelSet.has(notification.channel)) {
                scheduleDebouncedWake(`notify:${notification.channel}`)
            }
        })

        await client.connect()
        if (stopped || activeConnection !== connection) {
            await client.end().catch(() => undefined)
            return
        }

        for (const channel of channels) {
            await client.query(`LISTEN ${channel}`)
            if (stopped || activeConnection !== connection) {
                await client.end().catch(() => undefined)
                return
            }
        }

        backoffMs = initialBackoffMs
        logger.info('[idle-waker] LISTEN subscribed', {
            channelCount: channels.length,
        })

        if (!startupChecksRan && startupChecks.length > 0) {
            startupChecksRan = true
            // One query at a time: they share the LISTEN client.
            void (async () => {
                for (const check of startupChecks) {
                    if (stopped) return
                    if (await checkIsDue(check, 'startup-check')) {
                        scheduleDebouncedWake(`startup:${check.name}`)
                    }
                }
            })()
        }

        if (probeIntervalMs > 0) {
            probeTimer = setInterval(() => {
                void client
                    .query('SELECT 1')
                    .catch((error) => handleDisconnect(connection, error))
            }, probeIntervalMs)
            probeTimer.unref?.()
        }
    }

    function ensureConnected(): void {
        if (
            stopped ||
            activeConnection ||
            reconnectTimer ||
            channels.length === 0
        ) {
            return
        }
        const connection: ListenConnection = {}
        activeConnection = connection
        void connect(connection).catch((error) =>
            handleDisconnect(connection, error),
        )
    }

    async function checkIsDue(
        check: Pick<IdleWakerSchedule, 'name' | 'onlyIfSql'>,
        kind: 'schedule-check' | 'startup-check',
    ): Promise<boolean> {
        if (!check.onlyIfSql) return true
        const client = activeConnection?.client
        if (!client) {
            reportCapturedError(
                new Error(
                    `Idle waker has no database connection for a ${kind}`,
                ),
                {
                    context: `self-hosting:idle-waker:${kind}`,
                    extras: { check: check.name },
                },
            )
            return true
        }
        try {
            const result = await client.query<Record<string, unknown>>(
                check.onlyIfSql,
            )
            const firstRow = result.rows[0]
            return firstRow ? Object.values(firstRow)[0] === true : false
        } catch (error) {
            reportCapturedError(error, {
                context: `self-hosting:idle-waker:${kind}`,
                extras: { check: check.name },
            })
            return true
        }
    }

    // Ticks fall on wall-clock slots (multiples of `intervalMs` since the Unix
    // epoch), not on a countdown from this process's start, so a restart of
    // the hosting process neither postpones nor repeats a tick.
    function scheduleTick(schedule: IdleWakerSchedule, slotMs: number): void {
        if (stopped) return
        const timer = setTimeout(
            () => {
                scheduleTimers.delete(timer)
                if (stopped) return
                void checkIsDue(schedule, 'schedule-check').then((due) => {
                    if (due) scheduleDebouncedWake(`schedule:${schedule.name}`)
                })
                scheduleTick(
                    schedule,
                    Math.max(
                        slotMs + schedule.intervalMs,
                        nextScheduleSlotMs(schedule.intervalMs, Date.now()),
                    ),
                )
            },
            Math.max(0, slotMs - Date.now()),
        )
        timer.unref?.()
        scheduleTimers.add(timer)
    }

    for (const schedule of schedules) {
        scheduleTick(
            schedule,
            nextScheduleSlotMs(schedule.intervalMs, Date.now()),
        )
    }

    ensureConnected()

    return {
        async stop(): Promise<void> {
            if (!stopped) {
                stopped = true
                if (debounceTimer) {
                    clearTimeout(debounceTimer)
                    debounceTimer = undefined
                }
                if (startupWakeRetryTimer) {
                    clearTimeout(startupWakeRetryTimer)
                    startupWakeRetryTimer = undefined
                }
                if (reconnectTimer) {
                    clearTimeout(reconnectTimer)
                    reconnectTimer = undefined
                }
                for (const timer of scheduleTimers) {
                    clearTimeout(timer)
                }
                scheduleTimers.clear()
                pendingReasons.clear()
                wakeAbortController?.abort()
                closeActiveConnection()
            }
            await Promise.allSettled([
                closing,
                wakeInFlight ?? Promise.resolve(),
            ])
        },
    }
}
