import type { TranscriptSegment } from '@app/common/features/youtube/types'
import { decodeHTML } from '@app/common/utils/html-utils'

const stripHtml = (value: string): string =>
    decodeHTML(
        value
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim(),
    )

const parseTimestamp = (value: string): number | null => {
    const match = value.trim().match(/^(?:(\d+):)?(\d{2}):(\d{2})\.(\d{3})$/)
    if (!match) {
        return null
    }

    const hours = Number(match[1] ?? 0)
    const minutes = Number(match[2])
    const seconds = Number(match[3])
    const milliseconds = Number(match[4])

    return hours * 3600 + minutes * 60 + seconds + milliseconds / 1000
}

export const parseWebVttTranscript = (vtt: string): TranscriptSegment[] => {
    const segments: TranscriptSegment[] = []
    const blocks = vtt.replace(/\r/g, '').split(/\n{2,}/)

    for (const block of blocks) {
        const lines = block
            .split('\n')
            .map((line) => line.trim())
            .filter((line) => line.length > 0)

        if (lines.length === 0 || lines[0] === 'WEBVTT') {
            continue
        }

        const timingLine = lines.find((line) => line.includes('-->'))
        if (!timingLine) {
            continue
        }

        const timingMatch = timingLine.match(/^([^\s]+)\s+-->\s+([^\s]+)/)
        if (!timingMatch) {
            continue
        }

        const start = parseTimestamp(timingMatch[1])
        const end = parseTimestamp(timingMatch[2])
        if (start == null || end == null || end < start) {
            continue
        }

        const timingIndex = lines.indexOf(timingLine)
        const text = stripHtml(lines.slice(timingIndex + 1).join(' '))
        if (!text.length) {
            continue
        }

        segments.push({
            text,
            start,
            offset: start,
            duration: Math.max(end - start, 0),
        })
    }

    return segments
}
