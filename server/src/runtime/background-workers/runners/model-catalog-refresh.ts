import { createRunnerLogger } from '../runner-logger'
import {
    createWorkerFunctionDeps,
    createWorkerLockService,
    createWorkerDatabaseClient,
} from '../dependencies'
import type { BackgroundWorkerActivityReporter } from '../types'

const REFRESH_HOUR_UTC = 3
const LOCK_NAME = 'memex-background-worker:model-catalog-refresh'

function msUntilNextRefresh(now: number): number {
    const next = new Date(now)
    next.setUTCHours(REFRESH_HOUR_UTC, 0, 0, 0)
    if (next.getTime() <= now) next.setUTCDate(next.getUTCDate() + 1)
    return next.getTime() - now
}

/**
 * Refreshes the OpenRouter and AI IQ model catalogs daily at 03:00
 * UTC. Two refreshes that overlap can mark each other's rows unavailable, so a
 * Postgres advisory lock lets one worker replica refresh; the others skip.
 */
export function createModelCatalogRefreshRunner({
    activity,
    consoleLike,
}: {
    activity?: BackgroundWorkerActivityReporter
    consoleLike?: Pick<Console, 'log' | 'error'>
} = {}) {
    const logger = createRunnerLogger(consoleLike)
    const deps = createWorkerFunctionDeps({
        db: createWorkerDatabaseClient(),
        requestUrl: 'http://localhost/background-workers/model-catalog-refresh',
    })
    const lock = createWorkerLockService('memex-model-catalog-refresh-lock')
    let refreshTimer: ReturnType<typeof setTimeout> | null = null
    let activeRefresh: ReturnType<typeof runRefresh> | null = null
    let stopping = false

    function reportError(error: unknown) {
        logger.error('[model-catalog-refresh-runner] failed', { error })
        deps.services.backendSentry.captureException(error, {
            context: 'ai-model-catalog:refresh',
        })
    }

    async function runRefresh() {
        const finishCheck = activity?.beginWorkCheck('model-catalog-refresh')
        let didWork = false
        try {
            const outcome = await lock.runExclusive({
                lockName: LOCK_NAME,
                onClientError: reportError,
                job: () =>
                    deps.aiModelCatalogWorkflow.refreshOpenRouterModelCatalog({
                        refreshedAt: new Date(
                            deps.getServerTimestamp(),
                        ).toISOString(),
                    }),
            })
            if (outcome.acquired) {
                didWork = true
                logger.info('[model-catalog-refresh-runner] refreshed', {
                    ...outcome.result,
                })
            }
            return outcome
        } finally {
            finishCheck?.({ didWork, hasPendingWork: false })
        }
    }

    function refresh() {
        activeRefresh ??= runRefresh().finally(() => {
            activeRefresh = null
        })
        return activeRefresh
    }

    function scheduleNextRefresh() {
        if (stopping) return
        refreshTimer = setTimeout(() => {
            if (stopping) return
            scheduleNextRefresh()
            void refresh().catch(reportError)
        }, msUntilNextRefresh(Date.now()))
        refreshTimer.unref?.()
    }

    return {
        async start() {
            if (refreshTimer) return
            stopping = false
            scheduleNextRefresh()
            // A new installation has no catalog until the first refresh, and the
            // provider runtime needs one, so it does not wait for 03:00.
            if (!(await deps.storage.aiModelCatalog.hasModelCatalogs())) {
                void refresh().catch(reportError)
            }
        },
        async stop() {
            stopping = true
            if (refreshTimer) {
                clearTimeout(refreshTimer)
                refreshTimer = null
            }
            await Promise.allSettled([activeRefresh])
        },
        async run() {
            return refresh()
        },
    }
}
