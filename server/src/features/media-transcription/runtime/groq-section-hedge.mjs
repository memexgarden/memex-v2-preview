// A section request that runs much longer than the other sections of the same
// transcription is sent a second time and the first answer wins. A section
// whose request failed after its own retries also gets a second copy, so one
// bad request does not lose the section. Each section gets one copy at most.
const HEDGE_MIN_DELAY_MS = 3_000
const HEDGE_MEDIAN_FACTOR = 2
const HEDGE_MIN_SAMPLES = 3
// Media of one section has no other sections to compare with.
const HEDGE_FALLBACK_DELAY_MS = 6_000
// Copies while Groq answers 429 or 503 would only add to the pressure.
const HEDGE_PAUSE_AFTER_BACKPRESSURE_MS = 15_000
const HEDGE_CHECK_INTERVAL_MS = 250

export function createHedgedGroqSections(transcribeSectionAudio) {
    const durations = []
    let lastBackpressureAt = Number.NEGATIVE_INFINITY
    const stats = {
        groqHedgeCount: 0,
        groqHedgeWinCount: 0,
        groqFailoverCount: 0,
    }

    const hedgeDelayMs = () => {
        if (durations.length < HEDGE_MIN_SAMPLES) {
            return HEDGE_FALLBACK_DELAY_MS
        }
        const sorted = [...durations].sort((a, b) => a - b)
        const median = sorted[Math.floor(sorted.length / 2)]
        return Math.max(HEDGE_MIN_DELAY_MS, HEDGE_MEDIAN_FACTOR * median)
    }

    const transcribe = (args) =>
        new Promise((resolve, reject) => {
            const startedAt = Date.now()
            let settled = false
            let copied = false
            let running = 0
            let timer = null

            const onBackpressure = () => {
                lastBackpressureAt = Date.now()
                args.onBackpressure?.()
            }
            const finish = () => {
                settled = true
                clearInterval(timer)
            }
            const launch = (isCopy) => {
                running += 1
                const attemptStartedAt = Date.now()
                Promise.resolve()
                    .then(() =>
                        transcribeSectionAudio({ ...args, onBackpressure }),
                    )
                    .then(
                        (value) => {
                            running -= 1
                            durations.push(Date.now() - attemptStartedAt)
                            if (settled) return
                            finish()
                            if (isCopy) stats.groqHedgeWinCount += 1
                            resolve(value)
                        },
                        (error) => {
                            running -= 1
                            if (settled) return
                            if (!copied) {
                                copied = true
                                stats.groqFailoverCount += 1
                                launch(true)
                                return
                            }
                            if (running > 0) return
                            finish()
                            reject(error)
                        },
                    )
            }

            timer = setInterval(() => {
                if (settled || copied) return
                const now = Date.now()
                if (now - lastBackpressureAt < HEDGE_PAUSE_AFTER_BACKPRESSURE_MS) {
                    return
                }
                if (now - startedAt < hedgeDelayMs()) return
                copied = true
                stats.groqHedgeCount += 1
                launch(true)
            }, HEDGE_CHECK_INTERVAL_MS)
            launch(false)
        })

    return {
        transcribe,
        getStats: () => ({ ...stats }),
    }
}
