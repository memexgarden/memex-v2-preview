const DEFAULT_CONCURRENCY_REDUCE_STEP = 6
const DEFAULT_CONCURRENCY_RECOVERY_STEP = 2
const DEFAULT_SUCCESS_STREAK_FOR_RECOVERY = 6

/**
 * Adaptive Groq upload pool: starts at `maxConcurrency`, drops toward
 * `minConcurrency` on 429/503 backpressure, and recovers after consecutive
 * successes. Tracks transcription wall-clock span across all uploads.
 */
export function createAdaptiveGroqUploader({
    maxConcurrency,
    minConcurrency,
    reduceStep = DEFAULT_CONCURRENCY_REDUCE_STEP,
    recoveryStep = DEFAULT_CONCURRENCY_RECOVERY_STEP,
    successStreakForRecovery = DEFAULT_SUCCESS_STREAK_FOR_RECOVERY,
    onConcurrencyChange = null,
    signal = null,
}) {
    const safeMax = Math.max(1, maxConcurrency)
    const safeMin = Math.max(1, Math.min(minConcurrency, safeMax))
    let currentConcurrency = safeMax
    let successStreak = 0
    let activeCount = 0
    let firstStartedAt = null
    let lastFinishedAt = null
    const pending = []

    const pump = () => {
        while (activeCount < currentConcurrency && pending.length > 0) {
            const entry = pending.shift()
            if (signal?.aborted) {
                entry.reject(signal.reason ?? new Error('Upload aborted'))
                continue
            }
            activeCount += 1
            if (firstStartedAt == null) {
                firstStartedAt = Date.now()
            }

            const onBackpressure = () => {
                const previous = currentConcurrency
                // With no upper limit the current limit is infinite, so
                // narrow from the requests actually in flight.
                currentConcurrency = Math.max(
                    safeMin,
                    Math.min(currentConcurrency, activeCount) - reduceStep,
                )
                successStreak = 0
                if (currentConcurrency !== previous) {
                    onConcurrencyChange?.({
                        reason: 'backpressure',
                        previousConcurrency: previous,
                        currentConcurrency,
                    })
                }
            }

            Promise.resolve()
                .then(() => entry.task({ onBackpressure }))
                .then(
                    (value) => {
                        lastFinishedAt = Date.now()
                        activeCount -= 1
                        successStreak += 1
                        if (
                            successStreak >= successStreakForRecovery &&
                            currentConcurrency < safeMax
                        ) {
                            const previous = currentConcurrency
                            currentConcurrency = Math.min(
                                safeMax,
                                currentConcurrency + recoveryStep,
                            )
                            successStreak = 0
                            onConcurrencyChange?.({
                                reason: 'recovery',
                                previousConcurrency: previous,
                                currentConcurrency,
                            })
                        }
                        entry.resolve(value)
                        pump()
                    },
                    (error) => {
                        lastFinishedAt = Date.now()
                        activeCount -= 1
                        entry.reject(error)
                        pump()
                    },
                )
        }
    }

    if (signal) {
        signal.addEventListener(
            'abort',
            () => {
                while (pending.length > 0) {
                    const entry = pending.shift()
                    entry.reject(signal.reason ?? new Error('Upload aborted'))
                }
            },
            { once: true },
        )
    }

    return {
        enqueue(task) {
            if (signal?.aborted) {
                return Promise.reject(
                    signal.reason ?? new Error('Upload aborted'),
                )
            }
            return new Promise((resolve, reject) => {
                pending.push({ task, resolve, reject })
                pump()
            })
        },
        getTranscriptionDurationMs() {
            if (firstStartedAt == null || lastFinishedAt == null) {
                return 0
            }
            return Math.max(0, lastFinishedAt - firstStartedAt)
        },
        getCurrentConcurrency() {
            return currentConcurrency
        },
    }
}
