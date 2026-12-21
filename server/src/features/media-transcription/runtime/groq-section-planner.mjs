export const SECTION_MIN_DURATION_MS = 60_000
export const SECTION_MAX_DURATION_MS = 120_000
export const SECTION_OVERLAP_MS = 3_000
export const SECTION_TAIL_MERGE_MAX_MS = 10_000

export function parseSilenceDetectionLine(line) {
    if (typeof line !== 'string') {
        return null
    }

    const endMatch = line.match(
        /silence_end:\s*(\d+(?:\.\d+)?)(?:\s*\|\s*silence_duration:\s*(\d+(?:\.\d+)?))?/,
    )
    if (endMatch) {
        const endMs = Math.round(Number.parseFloat(endMatch[1]) * 1000)
        const durationMs =
            endMatch[2] != null
                ? Math.round(Number.parseFloat(endMatch[2]) * 1000)
                : 0
        const startMs = Math.max(0, endMs - durationMs)
        return {
            type: 'end',
            startMs,
            endMs,
            durationMs,
            midpointMs: Math.round((startMs + endMs) / 2),
        }
    }

    const startMatch = line.match(/silence_start:\s*(-?\d+(?:\.\d+)?)/)
    if (startMatch) {
        return {
            type: 'start',
            timeMs: Math.max(
                0,
                Math.round(Number.parseFloat(startMatch[1]) * 1000),
            ),
        }
    }

    return null
}

/**
 * Stateful section planner shared by streaming HLS silence detection and
 * offline local-file planning. Cuts at the first pause after 60 s (midpoint of
 * the pause) or at 120 s if no pause arrives, adding 3 s of overlap on each
 * side without removing any audio.
 */
export function createStreamingSectionPlanner({
    mediaDurationMs = 0,
    minDurationMs = SECTION_MIN_DURATION_MS,
    maxDurationMs = SECTION_MAX_DURATION_MS,
    overlapMs = SECTION_OVERLAP_MS,
    onSection,
}) {
    let sectionStartMs = 0
    let sectionIndex = 0
    let openSilenceStartMs = null
    let finished = false

    const emitSection = (rawEndMs, cutReason) => {
        const endMs =
            mediaDurationMs > 0
                ? Math.min(mediaDurationMs, Math.round(rawEndMs))
                : Math.round(rawEndMs)
        if (endMs <= sectionStartMs) {
            return
        }

        const clipStartMs = Math.max(0, sectionStartMs - overlapMs)
        const clipEndMs =
            mediaDurationMs > 0
                ? Math.min(mediaDurationMs, endMs + overlapMs)
                : endMs + overlapMs

        const section = {
            sectionIndex,
            startMs: sectionStartMs,
            endMs,
            clipStartMs,
            clipEndMs,
            cutReason,
        }
        sectionIndex += 1
        sectionStartMs = endMs
        onSection(section)
    }

    const shouldSkipForTail = (cutMs) => {
        if (mediaDurationMs <= 0) {
            return false
        }
        const remainingMs = mediaDurationMs - cutMs
        if (remainingMs < 3_000) {
            return true
        }
        return (
            remainingMs < SECTION_TAIL_MERGE_MAX_MS &&
            mediaDurationMs - sectionStartMs <= maxDurationMs + 5_000
        )
    }

    const emitHardCutsBefore = (targetMs) => {
        for (;;) {
            const hardCutMs = sectionStartMs + maxDurationMs
            if (targetMs <= hardCutMs || shouldSkipForTail(hardCutMs)) {
                break
            }
            emitSection(hardCutMs, 'max-duration')
        }
    }

    return {
        getCurrentSectionStartMs() {
            return sectionStartMs
        },
        getSectionCount() {
            return sectionIndex
        },
        onSilenceEvent(event) {
            if (finished || !event) {
                return
            }
            if (event.type === 'start') {
                openSilenceStartMs = event.timeMs
                return
            }
            if (event.type !== 'end') {
                return
            }

            openSilenceStartMs = null
            emitHardCutsBefore(event.midpointMs)

            const minCutMs = sectionStartMs + minDurationMs
            const maxCutMs = sectionStartMs + maxDurationMs
            let candidateCutMs = null
            if (event.midpointMs >= minCutMs && event.midpointMs <= maxCutMs) {
                candidateCutMs = event.midpointMs
            } else if (
                event.startMs < minCutMs &&
                event.endMs >= minCutMs + 250
            ) {
                const clampedEnd = Math.min(event.endMs, maxCutMs)
                candidateCutMs = Math.round((minCutMs + clampedEnd) / 2)
            }

            if (candidateCutMs != null && !shouldSkipForTail(candidateCutMs)) {
                emitSection(candidateCutMs, 'silence')
            }
        },
        advanceTime(decodedMs) {
            if (finished || !Number.isFinite(decodedMs)) {
                return
            }
            for (;;) {
                const maxCutMs = sectionStartMs + maxDurationMs
                if (decodedMs < maxCutMs) {
                    break
                }
                if (
                    openSilenceStartMs != null &&
                    openSilenceStartMs <= maxCutMs &&
                    decodedMs - openSilenceStartMs >= 500
                ) {
                    const cutMs = Math.min(
                        maxCutMs,
                        Math.max(
                            sectionStartMs + minDurationMs,
                            openSilenceStartMs + 250,
                        ),
                    )
                    if (shouldSkipForTail(cutMs)) {
                        break
                    }
                    emitSection(cutMs, 'silence')
                    continue
                }

                if (shouldSkipForTail(maxCutMs)) {
                    break
                }
                emitSection(maxCutMs, 'max-duration')
            }
        },
        finish(finalDurationMs = mediaDurationMs) {
            if (finished) {
                return
            }
            finished = true
            const targetEndMs = Math.max(
                mediaDurationMs > 0 ? mediaDurationMs : 0,
                Number.isFinite(finalDurationMs) ? finalDurationMs : 0,
            )
            if (targetEndMs > sectionStartMs) {
                emitSection(
                    targetEndMs,
                    sectionIndex === 0 ? 'single-pass' : 'final-tail',
                )
            }
        },
    }
}

export function planSectionsFromSilences({
    mediaDurationMs,
    silenceEvents,
    minDurationMs = SECTION_MIN_DURATION_MS,
    maxDurationMs = SECTION_MAX_DURATION_MS,
    overlapMs = SECTION_OVERLAP_MS,
}) {
    if (!Number.isFinite(mediaDurationMs) || mediaDurationMs <= 0) {
        return []
    }
    if (mediaDurationMs <= maxDurationMs) {
        return [
            {
                sectionIndex: 0,
                startMs: 0,
                endMs: Math.round(mediaDurationMs),
                clipStartMs: 0,
                clipEndMs: Math.round(mediaDurationMs),
                cutReason: 'single-pass',
            },
        ]
    }

    const sections = []
    const planner = createStreamingSectionPlanner({
        mediaDurationMs,
        minDurationMs,
        maxDurationMs,
        overlapMs,
        onSection: (section) => sections.push(section),
    })

    for (const event of silenceEvents ?? []) {
        planner.onSilenceEvent(event)
    }
    planner.advanceTime(mediaDurationMs)
    planner.finish(mediaDurationMs)
    return sections
}
