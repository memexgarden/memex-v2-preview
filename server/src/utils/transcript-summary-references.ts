export type TimestampedTranscriptSegment = {
    text: string
    start?: number
    offset?: number | string
}

function parseTimestamp(value: number | string | undefined): number {
    if (typeof value === 'number' && Number.isFinite(value)) return value
    if (typeof value !== 'string') return 0

    const parts = value
        .trim()
        .split(':')
        .map((part) => Number(part))
    if (parts.length < 2 || parts.length > 3 || parts.some(Number.isNaN)) {
        return 0
    }
    return parts.reduce((total, part) => total * 60 + part, 0)
}

function formatTimestamp(seconds: number): string {
    const normalized = Math.max(0, Math.floor(seconds))
    const hours = Math.floor(normalized / 3600)
    const minutes = Math.floor((normalized % 3600) / 60)
    const remainingSeconds = normalized % 60

    return hours > 0
        ? `${hours}:${String(minutes).padStart(2, '0')}:${String(
              remainingSeconds,
          ).padStart(2, '0')}`
        : `${minutes}:${String(remainingSeconds).padStart(2, '0')}`
}

export function formatTranscriptForSummary(
    segments: TimestampedTranscriptSegment[],
): string {
    return segments
        .map((segment) => {
            const text = segment.text.trim()
            if (!text) return null
            const timestamp = segment.start ?? parseTimestamp(segment.offset)
            return `[${formatTimestamp(timestamp)}] ${text}`
        })
        .filter((value): value is string => value != null)
        .join('\n')
}

export { stripTranscriptSummaryReferences } from '@app/common/features/youtube/utils/summary-references'
