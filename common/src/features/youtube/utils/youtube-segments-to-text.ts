import type { TranscriptSegment } from '../types'
import { decodeHTML } from '../../../utils/html-utils'

export function youtubeSegmentsToText(
    segments: TranscriptSegment[],
    separator: string = ' ',
): string {
    return [...segments]
        .sort((a, b) => Number(a.offset) - Number(b.offset))
        .map((segment) => decodeHTML(segment.text))
        .join(separator)
}
