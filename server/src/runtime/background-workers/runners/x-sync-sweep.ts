import { createRunnerLogger } from '../runner-logger'
import { createWorkerLockService } from '../dependencies'
import type { BackgroundWorkerActivityReporter } from '../types'
import { createXSyncWorkerFunctionDeps } from './x-history-import'

const SWEEP_INTERVAL_MS = 15 * 60_000
const SWEEP_BATCH_SIZE = 10
const LOCK_NAME = 'memex-background-worker:x-sync-sweep'

/**
 * Sweeps X sync connections every 15 minutes. Pausing and resuming
 * connections in the sweep are not claimed per row, so a Postgres advisory
 * lock lets one worker replica sweep at a time; the others skip that tick.
 */
export function createXSyncSweepRunner({
    activity,
    consoleLike,
}: {
    activity?: BackgroundWorkerActivityReporter
    consoleLike?: Pick<Console, 'log' | 'error'>
} = {}) {
    const logger = createRunnerLogger(consoleLike)
    const deps = createXSyncWorkerFunctionDeps(
        'http://localhost/background-workers/x-sync-sweep',
    )
    const lock = createWorkerLockService('memex-x-sync-sweep-lock')
    let sweepTimer: ReturnType<typeof setInterval> | null = null
    let activeSweep: ReturnType<typeof runSweep> | null = null
    let stopping = false

    function reportError(error: unknown) {
        logger.error('[x-sync-sweep-runner] failed', { error })
        deps.services.backendSentry.captureException(error, {
            context: 'background-workers.x-sync-sweep',
        })
    }

    async function runSweep() {
        const finishCheck = activity?.beginWorkCheck('x-sync-sweep')
        let didWork = false
        try {
            const outcome = await lock.runExclusive({
                lockName: LOCK_NAME,
                onClientError: reportError,
                job: () =>
                    deps.xSyncWorkflow.createLogic(deps).sweep({
                        batchSize: SWEEP_BATCH_SIZE,
                    }),
            })
            if (outcome.acquired) {
                const {
                    processedUserCount,
                    failedUserCount,
                    pausedUserCount,
                    savedItemCount,
                } = outcome.result
                didWork =
                    processedUserCount > 0 ||
                    failedUserCount > 0 ||
                    pausedUserCount > 0 ||
                    savedItemCount > 0
                logger.info('[x-sync-sweep-runner] swept', {
                    ...outcome.result,
                })
            }
            return outcome
        } finally {
            finishCheck?.({ didWork, hasPendingWork: false })
        }
    }

    function sweep() {
        activeSweep ??= runSweep().finally(() => {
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
                    void sweep().catch(reportError)
                }
            }, SWEEP_INTERVAL_MS)
            sweepTimer.unref?.()
            void sweep().catch(reportError)
        },
        async stop() {
            stopping = true
            if (sweepTimer) {
                clearInterval(sweepTimer)
                sweepTimer = null
            }
            await Promise.allSettled([activeSweep])
        },
        async run() {
            return sweep()
        },
    }
}
