import { createRunnerLogger } from '../runner-logger'
import {
    SaveContentBulkImportWorkerLogic,
    type SaveContentBulkImportDrainInput,
    type SaveContentBulkImportDrainResult,
} from '../../../features/save-content-bulk-import/logic/save-content-bulk-import-worker-logic'
import { SaveContentBulkImportWorkerService } from '../../../features/save-content-bulk-import/services/save-content-bulk-import-worker-service'
import { SaveContentBulkImportStorage } from '../../../features/save-content-bulk-import/storage/save-content-bulk-import-storage'
import type { BackendDatabaseClient } from '../../../types/database'
import { resolveFunctionsEndpoint } from '@app/common/features/cloud-functions/services/function-endpoint'
import { createWorkerDatabaseClient, getRequiredEnv } from '../dependencies'
import {
    getWorkerPayload,
    parsePositiveInteger,
    type BackgroundWorkerActivityReporter,
} from '../types'

const DEFAULT_SWEEP_INTERVAL_MS = 60_000
const MIN_SWEEP_INTERVAL_MS = 5_000
const DEFAULT_CLAIM_BATCH_SIZE = 100
const DEFAULT_REFILL_BATCH_SIZE = 100
const DEFAULT_CONCURRENCY = 100

function buildDrainInput(
    payload: unknown = {},
): SaveContentBulkImportDrainInput {
    const input = getWorkerPayload(payload)
    return {
        parentRequestId:
            typeof input.parentRequestId === 'string' &&
            input.parentRequestId.trim()
                ? input.parentRequestId.trim()
                : undefined,
        claimBatchSize: parsePositiveInteger(
            input.claimBatchSize ??
                input.batchSize ??
                process.env.SAVE_CONTENT_BULK_IMPORT_CLAIM_BATCH_SIZE ??
                process.env.SAVE_CONTENT_BULK_IMPORT_BATCH_SIZE,
            DEFAULT_CLAIM_BATCH_SIZE,
        ),
        refillBatchSize: parsePositiveInteger(
            input.refillBatchSize ??
                process.env.SAVE_CONTENT_BULK_IMPORT_REFILL_BATCH_SIZE,
            DEFAULT_REFILL_BATCH_SIZE,
        ),
        concurrency: parsePositiveInteger(
            input.concurrency ??
                process.env.SAVE_CONTENT_BULK_IMPORT_CONCURRENCY,
            DEFAULT_CONCURRENCY,
        ),
        staleAfterMinutes: parsePositiveInteger(
            input.staleAfterMinutes ??
                process.env.SAVE_CONTENT_BULK_IMPORT_STALE_AFTER_MINUTES,
            10,
        ),
    }
}

function createLogic(
    db: BackendDatabaseClient,
): SaveContentBulkImportWorkerLogic {
    return new SaveContentBulkImportWorkerLogic({
        storage: new SaveContentBulkImportStorage(db),
        service: new SaveContentBulkImportWorkerService({
            functionUrl:
                process.env.SAVE_CONTENT_ENTITY_FUNCTION_URL?.trim() ||
                `${resolveFunctionsEndpoint(getRequiredEnv('MEMEX_API_URL'), process.env.MEMEX_FUNCTIONS_URL)}/save-content-entity`,
            serviceRoleKey: getRequiredEnv('MEMEX_SERVICE_ROLE_KEY'),
            workerServiceToken: getRequiredEnv(
                'BACKGROUND_WORKER_SERVICE_TOKEN',
            ),
            fetch: globalThis.fetch.bind(globalThis),
        }),
    })
}

export function createSaveContentBulkImportRunner({
    activity,
    clearIntervalFn = clearInterval,
    consoleLike,
    createDatabaseClient = createWorkerDatabaseClient,
    createLogicFn = createLogic,
    setIntervalFn = setInterval,
}: {
    activity?: BackgroundWorkerActivityReporter
    clearIntervalFn?: typeof clearInterval
    consoleLike?: Pick<Console, 'log' | 'error'>
    createDatabaseClient?: () => BackendDatabaseClient
    createLogicFn?: (
        db: BackendDatabaseClient,
    ) => Pick<SaveContentBulkImportWorkerLogic, 'drain'>
    setIntervalFn?: typeof setInterval
} = {}) {
    const logger = createRunnerLogger(consoleLike)
    let sweepTimer: ReturnType<typeof setInterval> | null = null
    let stopping = false
    let activeDrainPromise: Promise<
        { ok: true } & SaveContentBulkImportDrainResult
    > | null = null

    async function runDrain(reason: string, payload: unknown = {}) {
        if (stopping && reason !== 'manual') {
            return { ok: true, skipped: true, reason: 'stopping' }
        }
        if (activeDrainPromise)
            return { ok: true, skipped: true, reason: 'already-running' }
        const input = buildDrainInput(payload)
        const finishCheck = activity?.beginWorkCheck('save-content-bulk-import')
        let didWork = false
        activeDrainPromise = (async () => {
            try {
                const result = await createLogicFn(
                    createDatabaseClient(),
                ).drain(input)
                if (
                    result.claimed > 0 ||
                    result.completed > 0 ||
                    result.failed > 0
                ) {
                    didWork = true
                }
                if (result.claimed > 0 || result.failed > 0) {
                    logger.info(
                        '[save-content-bulk-import-runner] drain completed',
                        { reason, ...result },
                    )
                }
                return { ok: true as const, ...result }
            } catch (error) {
                logger.error('[save-content-bulk-import-runner] drain failed', {
                    reason,
                    error,
                })
                throw error
            } finally {
                activeDrainPromise = null
                finishCheck?.({ didWork, hasPendingWork: false })
            }
        })()
        return activeDrainPromise
    }

    return {
        async start() {
            if (sweepTimer) return
            stopping = false
            sweepTimer = setIntervalFn(
                () => {
                    void runDrain('interval').catch(() => {})
                },
                parsePositiveInteger(
                    process.env.SAVE_CONTENT_BULK_IMPORT_SWEEP_INTERVAL_MS,
                    DEFAULT_SWEEP_INTERVAL_MS,
                    MIN_SWEEP_INTERVAL_MS,
                ),
            )
            sweepTimer.unref?.()
            void runDrain('startup').catch(() => {})
        },
        async stop() {
            stopping = true
            if (sweepTimer) {
                clearIntervalFn(sweepTimer)
                sweepTimer = null
            }
            await Promise.allSettled([activeDrainPromise])
        },
        async run(payload: unknown = {}) {
            return runDrain('manual', payload)
        },
    }
}
