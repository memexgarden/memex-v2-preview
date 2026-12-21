import { Effect } from 'effect'
import { createRunnerLogger } from '../runner-logger'
import type { MemexV1MigrationWorkerService } from '../../../features/memex-v1-migration/worker-service'
import { getWorkerPayload, parsePositiveInteger } from '../types'

export type UserDataMigrationRunner = ReturnType<
    typeof createUserDataMigrationRunner
>

const DEFAULT_IDLE_INTERVAL_MS = 5_000
const MIN_IDLE_INTERVAL_MS = 1_000
const DEFAULT_BATCH_SIZE = 1
const ON_DEMAND_IDLE_MS = 2 * 60_000
// The worker's retry backoff can defer a failed run for up to 15 minutes.
const ON_DEMAND_RETRY_IDLE_MS = 16 * 60_000

function buildRunInput(payload: unknown = {}) {
    const safePayload = getWorkerPayload(payload)
    return parsePositiveInteger(
        safePayload.batchSize ?? process.env.USER_DATA_MIGRATION_BATCH_SIZE,
        DEFAULT_BATCH_SIZE,
    )
}

function getRequiredRunId(payload: unknown = {}): string {
    const value = getWorkerPayload(payload).runId
    const runId = typeof value === 'string' ? value.trim() : ''
    if (!runId) throw new Error('Missing required runId')
    return runId
}

function getIdleIntervalMs() {
    return parsePositiveInteger(
        process.env.USER_DATA_MIGRATION_IDLE_INTERVAL_MS,
        DEFAULT_IDLE_INTERVAL_MS,
        MIN_IDLE_INTERVAL_MS,
    )
}

function createLogicEffect() {
    return Effect.gen(function* () {
        // Both modules load the save pipeline. A cold worker must accept the
        // wake request before that work consumes the caller's timeout.
        const [
            { MemexV1MigrationWorkerService },
            { getRequiredEnv, pdfSourceStorageBucket },
        ] = yield* Effect.tryPromise({
            try: () =>
                Promise.all([
                    import('../../../features/memex-v1-migration/worker-service.js'),
                    import('../dependencies.js'),
                ]),
            catch: (error) => error,
        })
        return yield* Effect.try({
            try: () => {
                getRequiredEnv('MEMEX_API_URL')
                getRequiredEnv('MEMEX_SERVICE_ROLE_KEY')
                return new MemexV1MigrationWorkerService({
                    pdfSourceStorageBucket,
                    serviceAccountJson: getRequiredEnv(
                        'V1_FIREBASE_SERVICE_ACCOUNT_JSON',
                    ),
                    v1FirebaseApiKey: getRequiredEnv('V1_FIREBASE_API_KEY'),
                    v1PdfStorageWorkerUrl: getRequiredEnv(
                        'V1_PDF_STORAGE_WORKER_URL',
                    ),
                })
            },
            catch: (error) => error,
        })
    })
}

// The runner methods are the worker's Promise boundary.
function createLogic() {
    return Effect.runPromise(createLogicEffect())
}

function wait(delayMs: number): Promise<void> {
    return new Promise<void>((resolve) => setTimeout(resolve, delayMs))
}

export function createUserDataMigrationRunner({
    consoleLike,
    createMigrationLogic: suppliedFactory,
    waitFn = wait,
    reportSweepError,
}: {
    consoleLike?: Pick<Console, 'log' | 'error'>
    createMigrationLogic?: () => Pick<
        MemexV1MigrationWorkerService,
        | 'runBatch'
        | 'retryFailedContentItems'
        | 'repairImportedAnnotations'
        | 'repairMissingAnnotationParents'
        | 'runFocusedPendingContentItems'
        | 'migrateStoredPdfContent'
    >
    waitFn?: (delayMs: number) => Promise<void>
    reportSweepError?: (error: unknown) => void
} = {}) {
    const logger = createRunnerLogger(consoleLike)
    const createMigrationLogic = suppliedFactory ?? createLogic
    let stopping = false
    let lastWakeAt = 0
    let loopPromise: Promise<void> | null = null
    let activeSweepPromise: Promise<
        { ok: true } & Awaited<
            ReturnType<MemexV1MigrationWorkerService['runBatch']>
        >
    > | null = null

    async function runSweep(reason: string, payload: unknown = {}) {
        if (activeSweepPromise) {
            return {
                ok: true,
                skipped: true,
                reason: 'already-running',
                claimed: 0,
                advanced: 0,
                failed: 0,
            }
        }

        activeSweepPromise = (async () => {
            try {
                const logic = await createMigrationLogic()
                const result = await logic.runBatch(buildRunInput(payload))
                if (result.claimed > 0 || result.failed > 0) {
                    logger.info(
                        '[user-data-migration-runner] sweep completed',
                        {
                            reason,
                            claimed: result.claimed,
                            advanced: result.advanced,
                            failed: result.failed,
                        },
                    )
                }
                return { ok: true as const, ...result }
            } finally {
                activeSweepPromise = null
            }
        })()

        return activeSweepPromise
    }

    async function runLoop(untilIdle: boolean) {
        let lastClaimAt = performance.now()
        let retryUntil = 0
        let reportedSweepError = false
        const isWithinWindow = () =>
            !untilIdle ||
            performance.now() <
                Math.max(
                    Math.max(lastClaimAt, lastWakeAt) + ON_DEMAND_IDLE_MS,
                    retryUntil,
                )
        // oxlint-disable-next-line eslint/no-unmodified-loop-condition -- stopping is mutated asynchronously by stop() while awaiting
        while (!stopping && isWithinWindow()) {
            try {
                const result = await runSweep('continuous')
                if (stopping) {
                    break
                }
                if (result.claimed > 0) lastClaimAt = performance.now()
                if (result.failed > 0)
                    retryUntil = performance.now() + ON_DEMAND_RETRY_IDLE_MS
                if (result.claimed === 0 || result.failed > 0) {
                    await waitFn(getIdleIntervalMs())
                }
            } catch (error) {
                if (!stopping) {
                    if (!reportedSweepError) {
                        reportSweepError?.(error)
                        reportedSweepError = true
                    }
                    logger.error('[user-data-migration-runner] sweep failed', {
                        error,
                    })
                    await waitFn(getIdleIntervalMs())
                }
            }
        }
    }

    return {
        async start({ untilIdle = false } = {}) {
            lastWakeAt = performance.now()
            if (loopPromise) {
                return
            }
            stopping = false
            loopPromise = runLoop(untilIdle).finally(() => {
                loopPromise = null
            })
        },
        async stop() {
            stopping = true
            await loopPromise
        },
        async run(payload: unknown = {}) {
            return runSweep('manual', payload)
        },
        async retryFailedContent(rawPayload: unknown = {}) {
            const payload = getWorkerPayload(rawPayload)
            const contentTypes = Array.isArray(payload.contentTypes)
                ? payload.contentTypes.filter(
                      (contentType): contentType is string =>
                          typeof contentType === 'string',
                  )
                : undefined
            const logic = await createMigrationLogic()
            return logic.retryFailedContentItems(getRequiredRunId(payload), {
                contentTypes,
            })
        },
        async repairAnnotationImages(rawPayload: unknown = {}) {
            const payload = getWorkerPayload(rawPayload)
            const logic = await createMigrationLogic()
            return logic.repairImportedAnnotations(getRequiredRunId(payload), {
                imagesOnly: payload.imagesOnly !== false,
            })
        },
        async repairMissingAnnotationParents(rawPayload: unknown = {}) {
            const payload = getWorkerPayload(rawPayload)
            const parentContentIds = payload.parentContentIds
            if (
                parentContentIds !== undefined &&
                (!Array.isArray(parentContentIds) ||
                    parentContentIds.length === 0 ||
                    parentContentIds.some(
                        (contentId) =>
                            typeof contentId !== 'string' || !contentId.trim(),
                    ))
            ) {
                throw new Error(
                    'Parent content selection must be a non-empty ID array',
                )
            }
            const logic = await createMigrationLogic()
            return logic.repairMissingAnnotationParents(
                getRequiredRunId(payload),
                {
                    dryRun: payload.dryRun !== false,
                    expectedPlanHash:
                        typeof payload.expectedPlanHash === 'string'
                            ? payload.expectedPlanHash
                            : undefined,
                    parentContentIds: Array.isArray(parentContentIds)
                        ? parentContentIds.filter(
                              (id): id is string => typeof id === 'string',
                          )
                        : undefined,
                },
            )
        },
        async runFocusedPendingContent(rawPayload: unknown = {}) {
            const payload = getWorkerPayload(rawPayload)
            const logic = await createMigrationLogic()
            return logic.runFocusedPendingContentItems(
                getRequiredRunId(payload),
                parsePositiveInteger(payload.limit, 300),
                {
                    excludeAttemptedSince:
                        typeof payload.excludeAttemptedSince === 'string'
                            ? payload.excludeAttemptedSince
                            : undefined,
                    includePreviouslyFailed:
                        payload.includePreviouslyFailed !== false,
                },
            )
        },
        async migrateStoredPdfs(rawPayload: unknown = {}) {
            const payload = getWorkerPayload(rawPayload)
            const logic = await createMigrationLogic()
            return logic.migrateStoredPdfContent(getRequiredRunId(payload), {
                dryRun: payload.dryRun === true,
            })
        },
    }
}
