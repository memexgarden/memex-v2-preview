import { clusterTranscript } from '@app/common/features/youtube/utils/cluster-transcript'
import { YoutubeTranscriptBackgroundRemoteInterface } from '@/features/youtube/background/types'
import type { TranscriptSegment as StoredTranscriptSegment } from '@app/common/features/transcript-display/types'
import type { TranscriptSegment as YoutubeTranscriptSegment } from '@app/common/features/youtube/types'

function toNumericValue(value: unknown): number {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value
    }
    if (typeof value === 'string' && value.trim().length > 0) {
        const parsed = Number(value)
        if (Number.isFinite(parsed)) {
            return parsed
        }
    }
    return 0
}

function normalizeTranscriptForClustering(
    transcript: Array<StoredTranscriptSegment | YoutubeTranscriptSegment>,
): YoutubeTranscriptSegment[] {
    return transcript
        .map((segment) => {
            const offset = toNumericValue(segment.offset)
            const start = toNumericValue(
                (segment as { start?: unknown }).start ?? segment.offset,
            )
            const duration = toNumericValue(segment.duration)

            return {
                text: segment.text,
                start,
                offset,
                duration,
            } as YoutubeTranscriptSegment
        })
        .filter((segment) => segment.text.trim().length > 0)
}

export const getYoutubeTranscriptSectionsForLLM = async (
    videoId: string,
    youtubeTranscriptsModule: YoutubeTranscriptBackgroundRemoteInterface,
    from?: number,
    to?: number,
    transcriptOverride?: Array<
        StoredTranscriptSegment | YoutubeTranscriptSegment
    >,
) => {
    const transcriptRes = transcriptOverride
        ? null
        : await youtubeTranscriptsModule.fetchTranscript(videoId, 'en')
    const transcriptSource = transcriptOverride ?? transcriptRes?.transcript
    if (!transcriptSource || transcriptSource.length === 0) {
        throw Error('No transcript found for this video')
    }
    const transcriptSegements = clusterTranscript({
        transcript: normalizeTranscriptForClustering(transcriptSource),
        minDuration: 25,
        maxDuration: 40,
        startTime: from,
        endTime: to,
    })
    const segments = transcriptSegements.map((seg) => ({
        startTime: seg.offset,
        text: seg.text,
    }))

    return {
        entityId: transcriptRes?.entityId ?? videoId,
        segments: segments,
    }
}
