import { Client as PgClient } from 'pg'
import { PostgresNamedEntityIndexingService } from '../../../features/named-entities/services/postgres-named-entity-indexing-service'
import { createChatThreadIndexingQueueLogic } from '../../../functions/create-indexing-runner-logic'
import {
    createWorkerDatabaseClient,
    createWorkerFunctionDeps,
    getWorkerDatabaseUrl,
} from '../dependencies'
import type { BackgroundWorkerRunnerOptions } from '../types'

// public.enqueue_chat_thread_indexing() notifies this channel when chat messages
// or chatThread titles are durably written, updated, or deleted.
const NOTIFY_CHANNEL = 'memex_chat_thread_indexing'
const FALLBACK_SWEEP_MS = 60_000
const BATCH_SIZE = 10

export function createChatThreadIndexingRunner(
    options: BackgroundWorkerRunnerOptions = {},
) {
    const { activity } = options
    const db = createWorkerDatabaseClient()
    const deps = createWorkerFunctionDeps({
        db,
        requestUrl: 'http://localhost/background-workers/chat-thread-indexing',
    })
    const logic = createChatThreadIndexingQueueLogic(deps)
    const notifications = new PostgresNamedEntityIndexingService(
        (config) => new PgClient(config),
        getWorkerDatabaseUrl(),
    )
    let fallbackTimer: ReturnType<typeof setInterval> | null = null
    let activeDrain: Promise<void> | null = null
    let drainRequested = false
    let stopping = false

    function reportError(message: string, error: unknown) {
        deps.services.logger.error(
            '[chat-thread-indexing-runner] operation failed',
            { context: message, error },
        )
        deps.services.backendSentry.captureException(error, {
            context: 'background-workers.chat-thread-indexing',
            extras: { message },
        })
    }

    async function drain(reason: string) {
        const finishCheck = activity?.beginWorkCheck('chat-thread-indexing')
        let didWork = false
        try {
            const result = await logic.drain({ batchSize: BATCH_SIZE })
            if (result.claimed > 0) {
                didWork = true
                deps.services.logger.info(
                    '[chat-thread-indexing-runner] drained',
                    { reason, ...result },
                )
            }
        } catch (error) {
            reportError(`drain failed reason=${reason}`, error)
        } finally {
            activeDrain = null
            const shouldReschedule = drainRequested && !stopping
            finishCheck?.({ didWork, hasPendingWork: shouldReschedule })
            if (shouldReschedule) {
                drainRequested = false
                scheduleDrain('requested-while-running')
            }
        }
    }

    function scheduleDrain(reason: string) {
        if (stopping) {
            return
        }
        if (activeDrain) {
            drainRequested = true
            return
        }
        activeDrain = drain(reason)
    }

    async function closeListenClients() {
        for (const error of await notifications.closeAll()) {
            reportError('failed to close listen client', error)
        }
    }

    async function startListen() {
        try {
            await notifications.subscribe({
                channel: NOTIFY_CHANNEL,
                applicationName: 'memex-chat-thread-indexing-listener',
                onNotification: () => scheduleDrain('notify'),
                onError: (error) => reportError('listen client error', error),
                onEnd: () => {
                    if (!stopping) {
                        deps.services.logger.warn(
                            '[chat-thread-indexing-runner] listen client ended',
                            { channel: NOTIFY_CHANNEL },
                        )
                    }
                },
            })
        } catch (error) {
            reportError(
                'failed to start LISTEN; draining on the fallback timer only',
                error,
            )
            await closeListenClients()
        }
    }

    return {
        async start() {
            if (fallbackTimer) return
            stopping = false
            fallbackTimer = setInterval(
                () => scheduleDrain('fallback-timer'),
                FALLBACK_SWEEP_MS,
            )
            await startListen()
            scheduleDrain('startup')
        },
        async stop() {
            stopping = true
            drainRequested = false
            if (fallbackTimer) {
                clearInterval(fallbackTimer)
                fallbackTimer = null
            }
            await closeListenClients()
            await Promise.allSettled([activeDrain])
        },
        async run() {
            return logic.drain({ batchSize: BATCH_SIZE })
        },
    }
}
