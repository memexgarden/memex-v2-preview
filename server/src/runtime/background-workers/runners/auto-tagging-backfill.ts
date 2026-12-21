import { createRunnerLogger } from '../runner-logger'
import { sweepAutoTaggingBackfill } from '../../../features/auto-tagging/logic/backfill'
import { Client as PgClient } from 'pg'
import {
    retryConnectionFailedAutoTagging,
    retryConnectionFailedAutoTaggingAfterReconnect,
} from '../../../features/auto-tagging/logic/connection-retry'
import { PostgresNamedEntityIndexingService } from '../../../features/named-entities/services/postgres-named-entity-indexing-service'
import type { FunctionHandlerDeps } from '../../../functions/types'
import { captureBackendSentryException } from '../../core/process-error-handler'
import {
    createWorkerFunctionDeps,
    createWorkerDatabaseClient,
    getWorkerDatabaseUrl,
} from '../dependencies'
import {
    getWorkerPayload,
    parsePositiveInteger,
    type BackgroundWorkerActivityReporter,
} from '../types'

const DEFAULT_SWEEP_INTERVAL_MS = 30_000
const MIN_SWEEP_INTERVAL_MS = 1_000
const DEFAULT_CLAIM_BATCH_SIZE = 200
const DEFAULT_REFILL_BATCH_SIZE = 100
const DEFAULT_CONCURRENCY = 100
const DEFAULT_STALE_AFTER_MINUTES = 20
/** Emitted by the `ai_runtime_connections` triggers with the user id. */
const CONNECTION_CONNECTED_CHANNEL = 'ai_runtime_connection_connected'
const LISTEN_RECONNECT_DELAY_MS = 5_000
const USER_ID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function createFunctionDeps(): FunctionHandlerDeps {
    return createWorkerFunctionDeps({
        db: createWorkerDatabaseClient(),
        requestUrl: 'http://localhost/background-workers/auto-tagging-backfill',
    })
}

function buildSweepInput(payload: unknown = {}) {
    const safePayload = getWorkerPayload(payload)

    return {
        claimBatchSize: parsePositiveInteger(
            safePayload.claimBatchSize ?? safePayload.batchSize,
            parsePositiveInteger(
                process.env.AUTO_TAGGING_BACKFILL_CLAIM_BATCH_SIZE ??
                    process.env.AUTO_TAGGING_BACKFILL_BATCH_SIZE,
                DEFAULT_CLAIM_BATCH_SIZE,
            ),
        ),
        refillBatchSize: parsePositiveInteger(
            safePayload.refillBatchSize,
            parsePositiveInteger(
                process.env.AUTO_TAGGING_BACKFILL_REFILL_BATCH_SIZE,
                DEFAULT_REFILL_BATCH_SIZE,
            ),
        ),
        concurrency: parsePositiveInteger(
            safePayload.concurrency,
            parsePositiveInteger(
                process.env.AUTO_TAGGING_BACKFILL_CONCURRENCY,
                DEFAULT_CONCURRENCY,
            ),
        ),
        staleAfterMinutes: parsePositiveInteger(
            safePayload.staleAfterMinutes,
            parsePositiveInteger(
                process.env.AUTO_TAGGING_BACKFILL_STALE_AFTER_MINUTES,
                DEFAULT_STALE_AFTER_MINUTES,
            ),
        ),
    }
}

function getOptionalString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim().length > 0
        ? value.trim()
        : undefined
}

/**
 * A manual run with `connectionRetry` retries the auto-tagging that failed for
 * want of a connected account: for `userId` only, or for every user with a
 * connected account (connected since `connectedSince`, when given).
 */
function buildConnectionRetryInput(payload: unknown) {
    const safePayload = getWorkerPayload(payload)
    if (safePayload.connectionRetry == null) {
        return null
    }
    const retryPayload = getWorkerPayload(safePayload.connectionRetry)
    return {
        connectedSince: getOptionalString(retryPayload.connectedSince),
        userId: getOptionalString(retryPayload.userId),
        failedSince: getOptionalString(retryPayload.failedSince),
        dryRun: retryPayload.dryRun === true,
    }
}

function createNotificationService() {
    return new PostgresNamedEntityIndexingService(
        (config) => new PgClient(config),
        process.env.AUTO_TAGGING_BACKFILL_LISTEN_DATABASE_URL?.trim() ||
            getWorkerDatabaseUrl(),
    )
}

function getSweepIntervalMs() {
    return parsePositiveInteger(
        process.env.AUTO_TAGGING_BACKFILL_SWEEP_INTERVAL_MS,
        DEFAULT_SWEEP_INTERVAL_MS,
        MIN_SWEEP_INTERVAL_MS,
    )
}

export function createAutoTaggingBackfillRunner({
    activity,
    clearIntervalFn = clearInterval,
    consoleLike,
    createDeps = createFunctionDeps,
    setIntervalFn = setInterval,
    sweepFn = sweepAutoTaggingBackfill,
    connectionRetryFn = retryConnectionFailedAutoTaggingAfterReconnect,
    userConnectionRetryFn = retryConnectionFailedAutoTagging,
    notificationService = createNotificationService(),
}: {
    activity?: BackgroundWorkerActivityReporter
    clearIntervalFn?: typeof clearInterval
    consoleLike?: Pick<Console, 'log' | 'error'>
    createDeps?: () => FunctionHandlerDeps
    setIntervalFn?: typeof setInterval
    sweepFn?: typeof sweepAutoTaggingBackfill
    connectionRetryFn?: typeof retryConnectionFailedAutoTaggingAfterReconnect
    userConnectionRetryFn?: typeof retryConnectionFailedAutoTagging
    notificationService?: Pick<
        PostgresNamedEntityIndexingService,
        'subscribe' | 'closeAll'
    >
} = {}) {
    const logger = createRunnerLogger(consoleLike)
    let sweepTimer: ReturnType<typeof setInterval> | null = null
    let listenReconnectTimer: ReturnType<typeof setTimeout> | null = null
    let stopping = false
    /** Users whose retry is running; `true` when another notification arrived meanwhile. */
    const userRetries = new Map<string, boolean>()
    let activeSweepPromise: Promise<
        { ok: true } & Awaited<ReturnType<typeof sweepAutoTaggingBackfill>> & {
                connectionRetry?: Awaited<
                    ReturnType<
                        typeof retryConnectionFailedAutoTaggingAfterReconnect
                    >
                >
            }
    > | null = null

    /** Runs a manual `connectionRetry` request across users. */
    async function runManualConnectionRetry(
        input: NonNullable<ReturnType<typeof buildConnectionRetryInput>>,
        deps: FunctionHandlerDeps,
    ) {
        const result = await connectionRetryFn(input, deps)
        logger.info('[auto-tagging-backfill-runner] connection retry', {
            dryRun: input.dryRun,
            users: result.users
                .filter((user) => user.retryContentEntityIds.length > 0)
                .map((user) => ({
                    userId: user.userId,
                    items: user.retryContentEntityIds.length,
                    queued: user.queuedCount,
                    updated: user.updatedCount,
                })),
        })
        return result
    }

    /**
     * Once a user's account is connected again, queues the auto-tagging that
     * failed meanwhile and drains the queue. One retry per user at a time; a
     * notification during it runs it once more afterwards.
     */
    async function retryUserAfterReconnect(userId: string): Promise<void> {
        if (userRetries.has(userId)) {
            userRetries.set(userId, true)
            return
        }
        userRetries.set(userId, false)
        try {
            do {
                userRetries.set(userId, false)
                try {
                    const result = await userConnectionRetryFn(
                        { userId },
                        createDeps(),
                    )
                    if (result.retryContentEntityIds.length > 0) {
                        logger.info(
                            '[auto-tagging-backfill-runner] connection retry',
                            {
                                userId,
                                items: result.retryContentEntityIds.length,
                                queued: result.queuedCount,
                                updated: result.updatedCount,
                            },
                        )
                    }
                } catch (error) {
                    logger.error(
                        '[auto-tagging-backfill-runner] connection retry failed',
                        { userId, error },
                    )
                    await captureBackendSentryException(error, {
                        context: 'auto-tagging:connection-retry',
                        extras: { userId },
                    })
                }
                // oxlint-disable-next-line eslint/no-unmodified-loop-condition -- stopping is mutated asynchronously by stop() while awaiting
            } while (userRetries.get(userId) && !stopping)
        } finally {
            userRetries.delete(userId)
        }
        // A running drain claims the new queue rows itself.
        await runSweep('notify').catch(() => {})
    }

    async function startListen(): Promise<void> {
        try {
            await notificationService.subscribe({
                channel: CONNECTION_CONNECTED_CHANNEL,
                applicationName: 'memex-auto-tagging-connection-listener',
                onNotification: (notification) => {
                    const userId = notification.payload?.trim() ?? ''
                    if (!USER_ID_PATTERN.test(userId)) {
                        logger.error(
                            '[auto-tagging-backfill-runner] ignored notification with invalid user id',
                            { channel: notification.channel },
                        )
                        return
                    }
                    void retryUserAfterReconnect(userId)
                },
                onError: (error) => {
                    logger.error(
                        '[auto-tagging-backfill-runner] listen client error',
                        { channel: CONNECTION_CONNECTED_CHANNEL, error },
                    )
                },
                onEnd: () => {
                    if (!stopping) {
                        logger.error(
                            '[auto-tagging-backfill-runner] listen client ended; reconnecting',
                            { channel: CONNECTION_CONNECTED_CHANNEL },
                        )
                        scheduleListenReconnect()
                    }
                },
            })
            logger.info('[auto-tagging-backfill-runner] LISTEN subscribed', {
                channel: CONNECTION_CONNECTED_CHANNEL,
            })
        } catch (error) {
            logger.error(
                '[auto-tagging-backfill-runner] failed to start LISTEN; retrying',
                { channel: CONNECTION_CONNECTED_CHANNEL, error },
            )
            await captureBackendSentryException(error, {
                context: 'auto-tagging:connection-retry-listen',
            })
            scheduleListenReconnect()
        }
    }

    function scheduleListenReconnect(): void {
        if (stopping || listenReconnectTimer) {
            return
        }
        listenReconnectTimer = setTimeout(() => {
            listenReconnectTimer = null
            void startListen()
        }, LISTEN_RECONNECT_DELAY_MS)
        listenReconnectTimer.unref?.()
    }

    async function runSweep(reason: string, payload: unknown = {}) {
        if (stopping && reason !== 'manual') {
            return {
                ok: true,
                skipped: true,
                reason: 'stopping',
            }
        }
        if (activeSweepPromise) {
            return {
                ok: true,
                skipped: true,
                reason: 'already-running',
            }
        }

        const input = buildSweepInput(payload)
        const finishCheck = activity?.beginWorkCheck('auto-tagging-backfill')
        let didWork = false
        activeSweepPromise = (async () => {
            try {
                const deps = createDeps()
                const connectionRetryInput = buildConnectionRetryInput(payload)
                const connectionRetry = connectionRetryInput
                    ? await runManualConnectionRetry(connectionRetryInput, deps)
                    : undefined
                if (connectionRetryInput?.dryRun) {
                    return {
                        ok: true as const,
                        success: true,
                        claimed: 0,
                        completed: 0,
                        failed: 0,
                        connectionRetry,
                    }
                }
                const result = await sweepFn(input, deps)
                if (
                    result.claimed > 0 ||
                    result.completed > 0 ||
                    result.failed > 0
                ) {
                    didWork = true
                }
                if (result.claimed > 0 || result.failed > 0) {
                    logger.info(
                        '[auto-tagging-backfill-runner] sweep completed',
                        {
                            reason,
                            claimed: result.claimed,
                            completed: result.completed,
                            failed: result.failed,
                        },
                    )
                }
                return {
                    ok: true as const,
                    ...result,
                    connectionRetry,
                }
            } catch (error) {
                logger.error('[auto-tagging-backfill-runner] sweep failed', {
                    reason,
                    error,
                })
                throw error
            } finally {
                activeSweepPromise = null
                finishCheck?.({ didWork, hasPendingWork: false })
            }
        })()

        return activeSweepPromise
    }

    return {
        async start() {
            if (sweepTimer) {
                return
            }
            stopping = false

            sweepTimer = setIntervalFn(() => {
                void runSweep('interval').catch(() => {})
            }, getSweepIntervalMs())
            sweepTimer.unref?.()

            void runSweep('startup').catch(() => {})
            await startListen()
        },
        async stop() {
            stopping = true
            if (sweepTimer) {
                clearIntervalFn(sweepTimer)
                sweepTimer = null
            }
            if (listenReconnectTimer) {
                clearTimeout(listenReconnectTimer)
                listenReconnectTimer = null
            }
            for (const error of await notificationService.closeAll()) {
                logger.error(
                    '[auto-tagging-backfill-runner] failed to close listen client',
                    { error },
                )
            }
            await Promise.allSettled([activeSweepPromise])
        },
        async run(payload: unknown = {}) {
            return runSweep('manual', payload)
        },
    }
}
