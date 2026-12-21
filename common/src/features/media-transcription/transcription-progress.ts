import type { TranscriptSegment } from '../transcript-display/types'
import type { TranscriptionProgressChunk } from './types'

export {
    parseContentProcessingTranscriptionProgress,
    type ContentProcessingTranscriptionProgress,
    type MediaTranscriptionProgress,
    type TranscriptionProgressChunk,
    type TranscriptionProgressStage,
} from './types'

/**
 * The transcript of one video's chunks that can be shown so far. Chunks
 * finish out of order, so only the unbroken run from chunk 0 is included:
 * if chunk 6 is done but chunk 5 is not, neither is shown until 5 arrives.
 */
export function getInOrderTranscriptSegments(
    chunks: TranscriptionProgressChunk[],
    mediaKey: string,
): TranscriptSegment[] {
    const chunksByIndex = new Map(
        chunks
            .filter((chunk) => chunk.mediaKey === mediaKey)
            .map((chunk) => [chunk.chunkIndex, chunk]),
    )

    const segments: TranscriptSegment[] = []
    for (let index = 0; chunksByIndex.has(index); index++) {
        for (const segment of chunksByIndex.get(index)!.segments) {
            if (segment.text.trim().length === 0) {
                continue
            }
            segments.push({
                offset: segment.start,
                duration:
                    segment.end != null
                        ? Math.max(0, segment.end - segment.start)
                        : 0,
                text: segment.text,
            })
        }
    }
    return segments
}
