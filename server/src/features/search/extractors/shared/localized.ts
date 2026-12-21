import type { TranscriptSegment } from '@app/common/features/youtube/types'
import {
    flattenLocalizedSummaryText,
    flattenLocalizedTranscriptText,
    normalizeLocalizedSummaryMap,
    normalizeLocalizedTranscriptMap,
    selectPreferredLocalizedValue,
    selectPreferredLocalizedTranscriptValue,
} from '@app/common/features/youtube/utils/localized-metadata'

function toFiniteNumber(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value
    }
    if (typeof value === 'string' && value.trim().length > 0) {
        const parsed = Number(value)
        if (Number.isFinite(parsed)) {
            return parsed
        }
    }
    return null
}

export function extractLocalizedSummaryText(summary: unknown): string {
    return flattenLocalizedSummaryText(summary)
}

export function selectPreferredSummaryText(
    summary: unknown,
    requestedLanguage: string = 'en',
): { language: string; text: string } | null {
    const selected = selectPreferredLocalizedValue(
        normalizeLocalizedSummaryMap(summary, {
            defaultLanguage: requestedLanguage,
        }),
        requestedLanguage,
    )
    if (!selected) {
        return null
    }

    const text = selected.value.trim()
    return text.length > 0 ? { language: selected.language, text } : null
}

export function extractLocalizedTranscriptText(transcript: unknown): string {
    return flattenLocalizedTranscriptText(transcript)
}

export function selectPreferredTranscriptSegments(
    transcript: unknown,
    requestedLanguage: string = 'en',
): { language: string; segments: TranscriptSegment[] } | null {
    const localized = normalizeLocalizedTranscriptMap(transcript, {
        defaultLanguage: requestedLanguage,
    })
    const selected = selectPreferredLocalizedTranscriptValue(
        localized,
        requestedLanguage,
    )
    if (!selected) {
        return null
    }

    const segments = selected.value
        .map((segment) => {
            const offset = toFiniteNumber(segment.offset)
            const start = toFiniteNumber((segment as { start?: unknown }).start)
            const duration = toFiniteNumber(segment.duration)

            return {
                text: segment.text,
                start: start ?? offset ?? 0,
                offset: offset ?? start ?? 0,
                duration: duration ?? 0,
            } satisfies TranscriptSegment
        })
        .filter((segment) => segment.text.trim().length > 0)

    return segments.length > 0
        ? { language: selected.language, segments }
        : null
}
