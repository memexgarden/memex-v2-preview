import { Client as PgClient } from 'pg'
import { createRunnerLogger } from '../runner-logger'
import {
    ContentBodyCleanupLogic,
    type ContentBodyCleanupPassResult,
} from '../../../features/content-bodies/logic/maintenance'
import { ContentBodyMaintenanceStorage } from '../../../features/content-bodies/storage/maintenance'
import {
    createWorkerDatabaseClient,
    createWorkerFunctionDeps,
    getWorkerDatabaseUrl,
} from '../dependencies'
import {
    getWorkerPayload,
    parsePositiveInteger,
    type BackgroundWorkerActivityReporter,
} from '../types'

const DEFAULT_SWEEP_INTERVAL_MS = 60_000
const MIN_SWEEP_INTERVAL_MS = 1_000
const DEFAULT_BATCH_SIZE = 100

function createCleanupDependencies() {
    const deps = createWorkerFunctionDeps({
        db: createWorkerDatabaseClient(),
        requestUrl: 'http://localhost/background-workers/content-body-cleanup',
    })
    const sentry = deps.services.backendSentry
    const connectionString = getWorkerDatabaseUrl()
    return {
        sentry,
        logic: new ContentBodyCleanupLogic({
            contentBodies: deps.storage.contentBodies,
            maintenance: new ContentBodyMaintenanceStorage(
                () =>
                    new PgClient({
                        connectionString,
                        application_name: 'memex-content-body-cleanup',
                    }),
            ),
            sentry,
        }),
    }
}

function getBatchSize(payload: unknown = {}) {
    return parsePositiveInteger(
        getWorkerPayload(payload).batchSize,
        parsePositiveInteger(
            process.env.CONTENT_BODY_CLEANUP_BATCH_SIZE,
            DEFAULT_BATCH_SIZE,
        ),
    )
}

function getSweepIntervalMs() {
    return parsePositiveInteger(
        process.env.CONTENT_BODY_CLEANUP_SWEEP_INTERVAL_MS,
        DEFAULT_SWEEP_INTERVAL_MS,
        MIN_SWEEP_INTERVAL_MS,
    )
}

/**
 * Removes content-body objects that no metadata references any more. Paths are
 * claimed per row from the deletion queue, so replicas can run side by side.
 */
export function createContentBodyCleanupRunner({
    activity,
    consoleLike,
}: {
    activity?: BackgroundWorkerActivityReporter
    consoleLike?: Pick<Console, 'log' | 'error'>
} = {}) {
    const logger = createRunnerLogger(consoleLike)
    const { logic, sentry } = createCleanupDependencies()

    function reportError(error: unknown) {
        sentry.captureException(error, {
            context: 'background-workers.content-body-cleanup',
        })
    }
    let sweepTimer: ReturnType<typeof setInterval> | null = null
    let activeSweep: Promise<ContentBodyCleanupPassResult> | null = null
    let stopping = false

    async function runSweep(reason: string, payload: unknown) {
        const finishCheck = activity?.beginWorkCheck('content-body-cleanup')
        let didWork = false
        try {
            const result = await logic.runPass({
                batchSize: getBatchSize(payload),
            })
            if (result.removed > 0 || result.failed > 0) {
                didWork = true
                logger.info('[content-body-cleanup-runner] sweep completed', {
                    reason,
                    ...result,
                })
            }
            return result
        } finally {
            finishCheck?.({ didWork, hasPendingWork: false })
        }
    }

    function sweep(reason: string, payload: unknown = {}) {
        activeSweep ??= runSweep(reason, payload)
            .catch((error: unknown) => {
                logger.error('[content-body-cleanup-runner] sweep failed', {
                    reason,
                    error,
                })
                reportError(error)
                throw error
            })
            .finally(() => {
                activeSweep = null
            })
        return activeSweep
    }

    return {
        async start() {
            if (sweepTimer) return
            stopping = false
            sweepTimer = setInterval(() => {
                if (!stopping) {
                    void sweep('interval').catch(() => {})
                }
            }, getSweepIntervalMs())
            sweepTimer.unref?.()
            void sweep('startup').catch(() => {})
        },
        async stop() {
            stopping = true
            if (sweepTimer) {
                clearInterval(sweepTimer)
                sweepTimer = null
            }
            await Promise.allSettled([activeSweep])
        },
        async run(payload: unknown = {}) {
            return sweep('manual', payload)
        },
    }
}
