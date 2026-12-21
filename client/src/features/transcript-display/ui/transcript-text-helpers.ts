import { formatSecondsToHHMMSS } from '@app/common/utils/format-time'
import type { TranscriptSegment } from '@app/common/features/transcript-display/types'

export type TextPart = {
    text: string
    isSearchHit: boolean
}

export function formatTranscriptTimestamp(
    offset: TranscriptSegment['offset'],
): string {
    if (typeof offset === 'number' && Number.isFinite(offset)) {
        return formatSecondsToHHMMSS(offset)
    }
    return String(offset)
}

export function splitTextBySearchTerm(
    text: string,
    searchTerm: string,
): TextPart[] {
    const normalizedSearchTerm = searchTerm.trim()
    if (normalizedSearchTerm.length === 0) {
        return [{ text, isSearchHit: false }]
    }
    const lowerText = text.toLowerCase()
    const lowerSearchTerm = normalizedSearchTerm.toLowerCase()
    const parts: TextPart[] = []
    let cursor = 0
    let hitIndex = lowerText.indexOf(lowerSearchTerm)
    while (hitIndex !== -1) {
        if (hitIndex > cursor) {
            parts.push({
                text: text.slice(cursor, hitIndex),
                isSearchHit: false,
            })
        }
        const hitEndIndex = hitIndex + normalizedSearchTerm.length
        parts.push({
            text: text.slice(hitIndex, hitEndIndex),
            isSearchHit: true,
        })
        cursor = hitEndIndex
        hitIndex = lowerText.indexOf(lowerSearchTerm, cursor)
    }
    if (cursor < text.length) {
        parts.push({ text: text.slice(cursor), isSearchHit: false })
    }
    return parts
}
