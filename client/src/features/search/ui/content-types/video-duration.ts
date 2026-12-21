import type { VideoMediaEntry } from '@app/common/features/page-interactions/types'

function getPositiveFiniteNumber(value: unknown): number | undefined {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
        return undefined
    }

    return value
}

export function getVideoMediaDurationSeconds(
    video: Pick<VideoMediaEntry, 'duration' | 'duration_ms'>,
): number | undefined {
    const duration = getPositiveFiniteNumber(video.duration)
    if (duration != null) {
        return duration
    }

    const durationMs = getPositiveFiniteNumber(video.duration_ms)
    if (durationMs != null) {
        return durationMs / 1000
    }

    return undefined
}
