import { createRunnerLogger } from '../runner-logger'
import { invokeDirectFunction } from '../../../functions/direct-invoke'
import { isRegisteredUnaryFunctionName } from '../../../functions/registry'
import { setupDatabaseDeps } from '../../../functions/utils/setup-deps'
import type { FunctionHandlerDeps } from '../../../functions/types'
import {
    createWorkerApiUrlGetter,
    pdfSourceStorageBucket,
} from '../dependencies'
import {
    parsePositiveInteger,
    type BackgroundWorkerActivityReporter,
} from '../types'

const DEFAULT_SWEEP_INTERVAL_MS = 30_000
const MIN_SWEEP_INTERVAL_MS = 5_000

export function createXSyncWorkerFunctionDeps(
    requestUrl = 'http://localhost/background-workers/x-history',
): FunctionHandlerDeps {
    const deps: FunctionHandlerDeps = {
        // The standalone worker must use the real service graph even when the
        // adjacent edge-function environment enables function test services.
        ...setupDatabaseDeps({
            forceProductionServices: true,
            pdfSourceStorageBucket,
        }),
        getApiUrl: createWorkerApiUrlGetter(),
        request: new Request(requestUrl),
        userId: null,
    }
    deps.invokeRegisteredFunction = async (name, input, options = {}) => {
        if (!isRegisteredUnaryFunctionName(name)) {
            throw new Error(
                `Function "${name}" is not registered for direct unary invocation`,
            )
        }
        return invokeDirectFunction(name, input, {
            ...deps,
            userId: options.userId ?? deps.userId,
        })
    }
    return deps
}

export function createXHistoryImportRunner({
    activity,
    consoleLike,
}: {
    activity?: BackgroundWorkerActivityReporter
    consoleLike?: Pick<Console, 'error'>
} = {}) {
    const logger = createRunnerLogger(consoleLike)
    let sweepTimer: ReturnType<typeof setInterval> | null = null
    let activeDrain: Promise<void> | null = null
    let stopping = false

    async function drain() {
        const finishCheck = activity?.beginWorkCheck('x-history-import')
        let didWork = false
        try {
            const deps = createXSyncWorkerFunctionDeps()
            const logic = deps.xSyncWorkflow.createLogic(deps)
            // oxlint-disable-next-line eslint/no-unmodified-loop-condition -- stopping is mutated asynchronously by stop() while awaiting
            while (!stopping && (await logic.runImportStep()).claimed) {
                didWork = true
                activity?.noteWorkActivity('x-history-import')
                // Each step holds one user's lease, so users take turns.
            }
        } finally {
            finishCheck?.({ didWork, hasPendingWork: false })
        }
    }

    function runDrain() {
        activeDrain ??= drain()
            .catch((error: unknown) => {
                logger.error('[x-history-import-runner] failed', { error })
            })
            .finally(() => {
                activeDrain = null
            })
        return activeDrain
    }

    return {
        async start() {
            if (sweepTimer) return
            stopping = false
            sweepTimer = setInterval(
                () => {
                    if (!stopping) {
                        void runDrain()
                    }
                },
                parsePositiveInteger(
                    process.env.X_HISTORY_IMPORT_SWEEP_INTERVAL_MS,
                    DEFAULT_SWEEP_INTERVAL_MS,
                    MIN_SWEEP_INTERVAL_MS,
                ),
            )
            sweepTimer.unref?.()
            void runDrain()
        },
        async stop() {
            stopping = true
            if (sweepTimer) {
                clearInterval(sweepTimer)
                sweepTimer = null
            }
            await Promise.allSettled([activeDrain])
        },
        async run() {
            await runDrain()
            return { ok: true }
        },
    }
}
