import { createRunnerLogger } from '../runner-logger'
import type { ContentIndexingStartupResumeResult } from '../../../features/search/logic/content-indexing-startup-resume-logic'
import type { FunctionHandlerDeps } from '../../../functions/types'
import { createContentIndexingStartupResumeLogic } from '../../../functions/create-indexing-runner-logic'
import { createBackendServices } from '../../../services'
import { captureBackendSentryException } from '../../core/process-error-handler'
import {
    createWorkerDatabaseClient,
    createWorkerFunctionDeps,
    createWorkerLockService,
} from '../dependencies'
import type {
    BackgroundWorkerLockServiceInterface,
    ExclusiveRunResult,
} from '../services/advisory-lock'
import type { BackgroundWorkerActivityReporter } from '../types'

const LOCK_NAME = 'memex-resume:content-indexing'
const LOCK_APPLICATION_NAME = 'memex-content-indexing-resume'

function createResumeFunctionDeps(): FunctionHandlerDeps {
    const db = createWorkerDatabaseClient()
    const deps = createWorkerFunctionDeps({
        db,
        requestUrl:
            'http://localhost/background-workers/content-indexing-resume',
        services: createBackendServices({ db }),
    })
    deps.isServiceRequest = true
    return deps
}

/**
 * Resumes interrupted content indexing requests updated in the last 24 hours
 * and embeds any orphaned pending search chunks once per worker start, and
 * when core asks for it because an admin queued more chunks.
 *
 * Uses a short-lived Postgres session advisory lock while the pass runs and
 * releases both the lock and database connection as soon as it finishes.
 */
export function createContentIndexingResumeRunner({
    activity,
    consoleLike,
    createDeps = createResumeFunctionDeps,
    lock = createWorkerLockService(LOCK_APPLICATION_NAME),
}: {
    activity?: BackgroundWorkerActivityReporter
    consoleLike?: Pick<Console, 'log' | 'error'>
    createDeps?: () => FunctionHandlerDeps
    lock?: BackgroundWorkerLockServiceInterface
} = {}) {
    const logger = createRunnerLogger(consoleLike)
    let activeResume: Promise<
        ExclusiveRunResult<ContentIndexingStartupResumeResult>
    > | null = null
    let stopping = false
    let cachedDeps: FunctionHandlerDeps | null = null
    let logic: ReturnType<
        typeof createContentIndexingStartupResumeLogic
    > | null = null

    function getDeps(): FunctionHandlerDeps {
        cachedDeps ??= createDeps()
        return cachedDeps
    }

    function reportError(
        error: unknown,
        context = 'background-workers.content-indexing-resume',
        extras?: Record<string, string | number | boolean | null | undefined>,
    ): void {
        logger.error('[content-indexing-resume-runner] failed', {
            context,
            error,
        })
        if (cachedDeps) {
            cachedDeps.services.backendSentry.captureException(error, {
                context,
                extras,
            })
            return
        }
        void captureBackendSentryException(error, {
            context,
            extras,
        })
    }

    async function runResume(
        reason: 'startup' | 'manual',
    ): Promise<ExclusiveRunResult<ContentIndexingStartupResumeResult>> {
        const finishCheck = activity?.beginWorkCheck('content-indexing-resume')
        let didWork = false
        try {
            const outcome = await lock.runExclusive({
                lockName: LOCK_NAME,
                onClientError: (error) => {
                    reportError(
                        error,
                        'background-workers.content-indexing-resume:lock-client-error',
                        { reason },
                    )
                },
                job: async () => {
                    logic ??= createContentIndexingStartupResumeLogic(
                        await getDeps(),
                    )
                    return logic.resume({
                        isStopping: () => stopping,
                        onWorkActivity: () => {
                            activity?.noteWorkActivity(
                                'content-indexing-resume',
                            )
                        },
                    })
                },
            })
            if (outcome.acquired) {
                const {
                    resumedRequestCount,
                    failedRequestCount,
                    embeddedEntityCount,
                    failedEmbeddingEntityCount,
                } = outcome.result
                didWork =
                    resumedRequestCount > 0 ||
                    failedRequestCount > 0 ||
                    embeddedEntityCount > 0 ||
                    failedEmbeddingEntityCount > 0
                logger.info('[content-indexing-resume-runner] completed', {
                    reason,
                    ...outcome.result,
                })
            } else {
                logger.info('[content-indexing-resume-runner] skipped', {
                    reason,
                    locked: true,
                })
            }
            return outcome
        } catch (error) {
            reportError(error, 'background-workers.content-indexing-resume', {
                reason,
            })
            throw error
        } finally {
            finishCheck?.({ didWork, hasPendingWork: false })
        }
    }

    function resume(reason: 'startup' | 'manual') {
        activeResume ??= runResume(reason).finally(() => {
            activeResume = null
        })
        return activeResume
    }

    return {
        async start() {
            stopping = false
            void resume('startup').catch(() => {})
        },
        async stop() {
            stopping = true
            await Promise.allSettled([activeResume])
        },
        async run() {
            // A pass that already runs may not see the chunks queued since.
            await Promise.allSettled([activeResume])
            return resume('manual')
        },
    }
}
