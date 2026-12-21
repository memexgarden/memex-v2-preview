import { createRunnerLogger } from '../runner-logger'
import {
    MediaTranscriptionLogic,
    type MediaTranscriptionDrainInput,
    type MediaTranscriptionDrainResult,
} from '../../../features/media-transcription/logic'
import { MediaTranscriptionStorage } from '../../../features/media-transcription/storage'
import { createBackendServices } from '../../../services'
import type { FunctionHandlerDeps } from '../../../functions/types'
import type { BackendDatabaseClient } from '../../../types/database'
import {
    createWorkerFunctionDeps,
    createWorkerDatabaseClient,
    getRequiredEnv,
} from '../dependencies'
import {
    getWorkerPayload,
    parsePositiveInteger,
    type BackgroundWorkerActivityReporter,
} from '../types'

type RunnerDrainInput = Omit<
    MediaTranscriptionDrainInput,
    'candidateScanBatchSize'
> & { queuedAt?: number }

const DEFAULT_SWEEP_INTERVAL_MS = 60_000
const MIN_SWEEP_INTERVAL_MS = 5_000
const DEFAULT_CLAIM_BATCH_SIZE = 5
const DEFAULT_CANDIDATE_SCAN_BATCH_SIZE = 250
const DEFAULT_CONCURRENCY = 1
const DEFAULT_STALE_AFTER_MINUTES = 90
const DEFAULT_TARGETED_FOLLOW_UP_DELAY_MS = 500
const MAX_TARGETED_DEFERRED_ATTEMPTS = 120

function getProjectApiUrl() {
    return getRequiredEnv('MEMEX_API_URL').replace(/\/+$/g, '')
}

function getSweepIntervalMs() {
    return parsePositiveInteger(
        process.env.MEDIA_TRANSCRIPTION_SWEEP_INTERVAL_MS,
        DEFAULT_SWEEP_INTERVAL_MS,
        MIN_SWEEP_INTERVAL_MS,
    )
}

function getCandidateScanBatchSize(claimBatchSize: number) {
    return parsePositiveInteger(
        process.env.MEDIA_TRANSCRIPTION_CANDIDATE_SCAN_BATCH_SIZE,
        Math.max(DEFAULT_CANDIDATE_SCAN_BATCH_SIZE, claimBatchSize),
        claimBatchSize,
    )
}

function getTargetedFollowUpDelayMs() {
    return parsePositiveInteger(
        process.env.MEDIA_TRANSCRIPTION_TARGETED_FOLLOW_UP_DELAY_MS,
        DEFAULT_TARGETED_FOLLOW_UP_DELAY_MS,
        100,
    )
}

function buildDrainInput(payload: unknown = {}): RunnerDrainInput {
    const safePayload = getWorkerPayload(payload)
    const requestIds = Array.isArray(safePayload.requestIds)
        ? [
              ...new Set(
                  safePayload.requestIds
                      .filter(
                          (value): value is string => typeof value === 'string',
                      )
                      .map((value) => value.trim())
                      .filter(Boolean),
              ),
          ]
        : []
    const contentEntityId =
        typeof safePayload.contentEntityId === 'string' &&
        safePayload.contentEntityId.trim()
            ? safePayload.contentEntityId.trim()
            : undefined
    const claimBatchSize = parsePositiveInteger(
        safePayload.claimBatchSize ??
            safePayload.batchSize ??
            process.env.MEDIA_TRANSCRIPTION_CLAIM_BATCH_SIZE ??
            process.env.MEDIA_TRANSCRIPTION_BATCH_SIZE,
        DEFAULT_CLAIM_BATCH_SIZE,
    )

    return {
        requestIds,
        contentEntityId,
        ...(safePayload.retryFailed === true ? { retryFailed: true } : {}),
        mediaIndex:
            typeof safePayload.mediaIndex === 'number' &&
            Number.isInteger(safePayload.mediaIndex) &&
            safePayload.mediaIndex >= 0
                ? safePayload.mediaIndex
                : undefined,
        claimBatchSize,
        concurrency: parsePositiveInteger(
            safePayload.concurrency ??
                process.env.MEDIA_TRANSCRIPTION_CONCURRENCY,
            DEFAULT_CONCURRENCY,
        ),
        staleAfterMinutes: parsePositiveInteger(
            safePayload.staleAfterMinutes ??
                process.env.MEDIA_TRANSCRIPTION_STALE_AFTER_MINUTES,
            DEFAULT_STALE_AFTER_MINUTES,
        ),
    }
}

function createBackgroundFunctionDeps({
    db,
    userId,
}: {
    db: BackendDatabaseClient
    userId: string | null
}): FunctionHandlerDeps {
    return createWorkerFunctionDeps({
        db,
        userId,
        services: createBackendServices({ db }),
        requestUrl: `${getProjectApiUrl()}/background-workers/media-transcription`,
    })
}

async function runMediaTranscriptionDrain({
    input,
    db,
}: {
    input: RunnerDrainInput
    db: BackendDatabaseClient
}): Promise<MediaTranscriptionDrainResult> {
    const logic = new MediaTranscriptionLogic({
        storage: new MediaTranscriptionStorage(db),
        createFunctionDeps: (userId) =>
            createBackgroundFunctionDeps({ db, userId }),
    })
    return logic.drain({
        ...input,
        candidateScanBatchSize: getCandidateScanBatchSize(input.claimBatchSize),
    })
}

export function createMediaTranscriptionRunner({
    activity,
    clearIntervalFn = clearInterval,
    clearTimeoutFn = clearTimeout,
    consoleLike,
    createDatabaseClient = createWorkerDatabaseClient,
    drainFn = runMediaTranscriptionDrain,
    setIntervalFn = setInterval,
    setTimeoutFn = setTimeout,
}: {
    activity?: BackgroundWorkerActivityReporter
    clearIntervalFn?: typeof clearInterval
    clearTimeoutFn?: typeof clearTimeout
    consoleLike?: Pick<Console, 'log' | 'warn' | 'error'>
    createDatabaseClient?: () => BackendDatabaseClient
    drainFn?: typeof runMediaTranscriptionDrain
    setIntervalFn?: typeof setInterval
    setTimeoutFn?: typeof setTimeout
} = {}) {
    const logger = createRunnerLogger(consoleLike)
    let sweepTimer: ReturnType<typeof setInterval> | null = null
    let activeGlobalDrainPromise: Promise<MediaTranscriptionDrainResult> | null =
        null
    let activeTargetedDrainPromise: Promise<MediaTranscriptionDrainResult> | null =
        null
    const pendingTargetedInputs: RunnerDrainInput[] = []
    const deferredAttempts = new Map<string, number>()
    let targetedFollowUpTimer: ReturnType<typeof setTimeout> | null = null
    let stopped = false

    function isTargetedInput(input: RunnerDrainInput) {
        return (
            input.requestIds.length > 0 ||
            Boolean(input.contentEntityId) ||
            input.mediaIndex != null
        )
    }

    function mergePendingTargetedInput(input: RunnerDrainInput) {
        if (!isTargetedInput(input)) {
            return false
        }

        const pendingIndex = pendingTargetedInputs.findIndex(
            (pending) =>
                pending.contentEntityId === input.contentEntityId &&
                pending.mediaIndex === input.mediaIndex &&
                pending.retryFailed === input.retryFailed,
        )
        const pendingTargetedInput = pendingTargetedInputs[pendingIndex]
        const mergedRequestIds = [
            ...new Set([
                ...(pendingTargetedInput?.requestIds ?? []),
                ...input.requestIds,
            ]),
        ]
        const mergedInput: RunnerDrainInput = {
            requestIds: mergedRequestIds,
            ...(input.contentEntityId
                ? { contentEntityId: input.contentEntityId }
                : {}),
            queuedAt: pendingTargetedInput?.queuedAt ?? Date.now(),
            mediaIndex: pendingTargetedInput?.mediaIndex ?? input.mediaIndex,
            ...(pendingTargetedInput?.retryFailed === true ||
            input.retryFailed === true
                ? { retryFailed: true }
                : {}),
            claimBatchSize: Math.max(
                pendingTargetedInput?.claimBatchSize ??
                    DEFAULT_CLAIM_BATCH_SIZE,
                input.claimBatchSize,
                mergedRequestIds.length,
            ),
            concurrency: Math.max(
                pendingTargetedInput?.concurrency ?? DEFAULT_CONCURRENCY,
                input.concurrency,
            ),
            staleAfterMinutes: Math.min(
                pendingTargetedInput?.staleAfterMinutes ??
                    input.staleAfterMinutes,
                input.staleAfterMinutes,
            ),
        }
        if (pendingIndex < 0) {
            pendingTargetedInputs.push(mergedInput)
        } else {
            pendingTargetedInputs[pendingIndex] = mergedInput
        }
        activity?.setPendingWork('media-transcription:targeted', true)
        return true
    }

    function scheduleTargetedFollowUp(delayMs = getTargetedFollowUpDelayMs()) {
        if (
            stopped ||
            activeTargetedDrainPromise ||
            targetedFollowUpTimer != null ||
            pendingTargetedInputs.length === 0
        ) {
            return
        }
        targetedFollowUpTimer = setTimeoutFn(() => {
            targetedFollowUpTimer = null
            if (stopped || activeTargetedDrainPromise) {
                return
            }
            const nextInput = pendingTargetedInputs.shift()
            if (nextInput) {
                void startDrain(
                    'targeted-follow-up',
                    nextInput,
                    'targeted',
                ).catch(() => {})
            }
        }, delayMs)
    }

    function queueDeferredRequests(
        input: RunnerDrainInput,
        result: MediaTranscriptionDrainResult,
    ) {
        if (stopped) {
            return
        }
        const deferredIds = new Set(result.deferredRequestIds ?? [])
        for (const id of input.requestIds) {
            if (!deferredIds.has(id)) {
                deferredAttempts.delete(id)
            }
        }
        const requestIds = [...deferredIds].filter((id) => {
            const attempts = (deferredAttempts.get(id) ?? 0) + 1
            deferredAttempts.set(id, attempts)
            if (attempts === MAX_TARGETED_DEFERRED_ATTEMPTS) {
                deferredAttempts.delete(id)
                logger.warn(
                    '[media-transcription-runner] deferred wakeup limit reached',
                    { requestId: id, attempts },
                )
            }
            return attempts < MAX_TARGETED_DEFERRED_ATTEMPTS
        })
        if (requestIds.length > 0) {
            mergePendingTargetedInput({
                ...input,
                // Only retry these dependency-blocked requests, never broaden
                // the replay to completed or explicitly failed siblings.
                contentEntityId: undefined,
                mediaIndex: undefined,
                retryFailed: undefined,
                requestIds,
                claimBatchSize: Math.max(
                    input.claimBatchSize,
                    requestIds.length,
                ),
            })
        }
    }

    function startDrain(
        reason: string,
        input: RunnerDrainInput,
        kind: 'targeted' | 'global',
    ): Promise<MediaTranscriptionDrainResult> {
        const startedAt = Date.now()
        const checkName = `media-transcription:${kind}`
        const finishCheck = activity?.beginWorkCheck(checkName)
        let didWork = false
        const drainPromise = Promise.resolve().then(async () => {
            try {
                const result = await drainFn({
                    input,
                    db: createDatabaseClient(),
                })
                queueDeferredRequests(input, result)
                if (
                    result.claimed > 0 ||
                    result.completed > 0 ||
                    result.failed > 0 ||
                    (result.deferredRequestIds?.length ?? 0) > 0
                ) {
                    didWork = true
                }
                if (
                    result.claimed > 0 ||
                    result.failed > 0 ||
                    result.skipped > 0
                ) {
                    logger.info(
                        '[media-transcription-runner] drain completed',
                        {
                            reason,
                            claimed: result.claimed,
                            completed: result.completed,
                            failed: result.failed,
                            skipped: result.skipped,
                            deferred: result.deferredRequestIds?.length ?? 0,
                            durationMs: Date.now() - startedAt,
                            queueWaitMs:
                                startedAt - (input.queuedAt ?? startedAt),
                        },
                    )
                }
                return result
            } catch (error) {
                logger.error('[media-transcription-runner] drain failed', {
                    reason,
                    error,
                })
                throw error
            } finally {
                if (kind === 'targeted') {
                    activeTargetedDrainPromise = null
                } else {
                    activeGlobalDrainPromise = null
                }
                scheduleTargetedFollowUp()
                finishCheck?.({
                    didWork,
                    hasPendingWork:
                        kind === 'targeted'
                            ? !stopped &&
                              (pendingTargetedInputs.length > 0 ||
                                  targetedFollowUpTimer != null)
                            : false,
                })
            }
        })

        if (kind === 'targeted') {
            activeTargetedDrainPromise = drainPromise
        } else {
            activeGlobalDrainPromise = drainPromise
        }
        return drainPromise
    }

    return {
        async start() {
            if (sweepTimer != null) {
                return
            }
            stopped = false
            const intervalMs = getSweepIntervalMs()
            sweepTimer = setIntervalFn(() => {
                if (stopped || activeGlobalDrainPromise) {
                    return
                }
                void startDrain('sweep', buildDrainInput(), 'global').catch(
                    () => {},
                )
            }, intervalMs)
            void startDrain('startup', buildDrainInput(), 'global').catch(
                () => {},
            )
        },
        async stop() {
            stopped = true
            pendingTargetedInputs.length = 0
            deferredAttempts.clear()
            activity?.setPendingWork('media-transcription:targeted', false)
            activity?.setPendingWork('media-transcription:global', false)
            if (targetedFollowUpTimer != null) {
                clearTimeoutFn(targetedFollowUpTimer)
                targetedFollowUpTimer = null
            }
            if (sweepTimer) {
                clearIntervalFn(sweepTimer)
                sweepTimer = null
            }
            await Promise.allSettled(
                [activeGlobalDrainPromise, activeTargetedDrainPromise].filter(
                    Boolean,
                ),
            )
        },
        async run(payload: unknown = {}) {
            if (stopped) {
                return { accepted: false, reason: 'runner-stopped' }
            }
            const input = buildDrainInput(payload)
            if (isTargetedInput(input)) {
                for (const id of input.requestIds) {
                    deferredAttempts.delete(id)
                }
                if (
                    activeTargetedDrainPromise ||
                    targetedFollowUpTimer != null
                ) {
                    mergePendingTargetedInput(input)
                    return {
                        accepted: true,
                        queued: true,
                        reason: 'targeted-drain-active',
                    }
                }
                return startDrain('targeted', input, 'targeted')
            }

            if (activeGlobalDrainPromise) {
                return {
                    accepted: true,
                    skipped: true,
                    reason: 'global-drain-active',
                }
            }
            return startDrain('manual', input, 'global')
        },
    }
}
