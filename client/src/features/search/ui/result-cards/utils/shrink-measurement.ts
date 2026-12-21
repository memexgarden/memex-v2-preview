type ElementRef<T> =
    | ((instance: T | null) => void | (() => void))
    | { current: T | null }
    | null

export type ShrinkableTextBodyRenderProps = {
    textBodyRef?: ElementRef<HTMLDivElement>
    isTextBodyClamped?: boolean
    isCardExpanded?: boolean
    isPreviewCollapsed?: boolean
    collapsedTextLines?: number
}

// The measurements of all cards wait for one shared frame. They run in one
// synchronous pass, so React renders all their state writes together instead
// of committing once for each card.
let pendingMeasurements = new Set<() => void>()
let runningMeasurements = new Set<() => void>()
let cancelSharedFrame: (() => void) | null = null

const requestSharedFrame = (callback: () => void): (() => void) => {
    if (typeof window.requestAnimationFrame !== 'function') {
        const timeoutId = window.setTimeout(callback, 0)

        return () => window.clearTimeout(timeoutId)
    }

    const frameId = window.requestAnimationFrame(callback)

    return () => window.cancelAnimationFrame(frameId)
}

const runPendingMeasurements = () => {
    runningMeasurements = pendingMeasurements
    pendingMeasurements = new Set()
    cancelSharedFrame = null
    const errors: unknown[] = []
    for (const measure of runningMeasurements) {
        try {
            measure()
        } catch (error) {
            errors.push(error)
        }
    }
    runningMeasurements = new Set()
    if (errors.length === 1) {
        throw errors[0]
    }
    if (errors.length > 1) {
        throw new AggregateError(errors, 'Result card measurements failed')
    }
}

/**
 * Runs the callback in the next animation frame, together with the other
 * measurements scheduled for that frame. A measurement scheduled while the
 * frame runs waits for the frame after it.
 */
export const schedulePostPaintShrinkMeasurement = (
    callback: () => void,
): (() => void) => {
    const measurement = () => callback()
    pendingMeasurements.add(measurement)
    cancelSharedFrame ??= requestSharedFrame(runPendingMeasurements)

    return () => {
        runningMeasurements.delete(measurement)
        pendingMeasurements.delete(measurement)
        if (pendingMeasurements.size === 0 && cancelSharedFrame != null) {
            cancelSharedFrame()
            cancelSharedFrame = null
        }
    }
}
