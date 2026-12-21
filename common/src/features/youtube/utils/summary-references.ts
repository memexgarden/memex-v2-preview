import { parseTimestamp } from '../../../utils/format-time'

// Older summaries can include an arrow or a range. A range jumps to its start.
const reference =
    /(?:→\s*)?\[((?:\d{1,2}:)?\d{1,2}:[0-5]\d)(?:\s*[-–]\s*(?:\d{1,2}:)?\d{1,2}:[0-5]\d)?\]/g

export function splitTranscriptSummaryReferences(value: string) {
    const parts: Array<{ text: string; seconds?: number }> = []
    let offset = 0
    for (const match of value.matchAll(reference)) {
        if (match.index > offset) {
            parts.push({ text: value.slice(offset, match.index) })
        }
        parts.push({ text: match[0], seconds: parseTimestamp(match[1]) })
        offset = match.index + match[0].length
    }
    if (offset < value.length) parts.push({ text: value.slice(offset) })
    return parts
}

export function stripTranscriptSummaryReferences(value: string): string {
    return value
        .replace(reference, ' ')
        .replace(/\s+/g, ' ')
        .replace(/ +([.,;!?])/g, '$1')
        .trim()
}
