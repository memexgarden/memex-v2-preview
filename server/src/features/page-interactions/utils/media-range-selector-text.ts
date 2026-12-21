import type { YoutubeVideoLikeContentEntity } from '@app/common/features/page-interactions/types'
import { getYoutubePreferredTranscript } from '@app/common/features/youtube/utils/media'
import { youtubeSegmentsToText } from '@app/common/features/youtube/utils/youtube-segments-to-text'
import { formatSecondsToHHMMSS } from '@app/common/utils/format-time'
import { YOUTUBE_NO_SPEECH_TRANSCRIPT_TEXT } from '../../../utils/youtube-transcript'

type TranscriptSegmentLike = {
    text: string
    offset?: string | number
    start?: string | number
    duration?: string | number
}

type NormalizedTranscriptSegment = {
    text: string
    start: number
    offset: number
    duration: number
}

function normalizeTranscriptSegmentTime(value: unknown): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function normalizeMediaRangeTime(value: unknown): number | null {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        return null
    }

    return value
}

function normalizeTranscriptSegments(
    transcript: TranscriptSegmentLike[] | null | undefined,
): NormalizedTranscriptSegment[] {
    return (transcript ?? [])
        .map((segment) => ({
            text: segment.text,
            offset: normalizeTranscriptSegmentTime(
                segment.offset ?? segment.start,
            ),
            start: normalizeTranscriptSegmentTime(
                segment.start ?? segment.offset,
            ),
            duration: normalizeTranscriptSegmentTime(segment.duration),
        }))
        .filter((segment) => segment.text.trim().length > 0)
        .sort((left, right) => left.offset - right.offset)
}

function isNoSpeechTranscript(
    transcript: NormalizedTranscriptSegment[],
): boolean {
    if (transcript.length !== 1) {
        return false
    }

    const [segment] = transcript
    return (
        segment.text.trim() === YOUTUBE_NO_SPEECH_TRANSCRIPT_TEXT &&
        segment.offset === 0 &&
        segment.duration === 0
    )
}

export function buildMediaRangeFallbackText(params: {
    startTime?: number | null
    endTime?: number | null
}): string | null {
    if (params.startTime == null) {
        return null
    }

    const formattedStart = formatSecondsToHHMMSS(params.startTime)

    if (
        params.endTime != null &&
        Number.isFinite(params.endTime) &&
        params.endTime > params.startTime
    ) {
        return `Video segment ${formattedStart} to ${formatSecondsToHHMMSS(params.endTime)}`
    }

    return `Video segment at ${formattedStart}`
}

export function extractMediaRangeTranscriptText(params: {
    transcript: TranscriptSegmentLike[] | null | undefined
    startTime?: number | null
    endTime?: number | null
    maxSegments?: number
}): string | null {
    if (params.startTime == null) {
        return null
    }

    const transcript = normalizeTranscriptSegments(params.transcript)
    if (transcript.length === 0 || isNoSpeechTranscript(transcript)) {
        return null
    }

    let selectedSegments: NormalizedTranscriptSegment[] = []
    if (params.endTime != null && params.endTime > params.startTime) {
        selectedSegments = transcript.filter((segment) => {
            const segmentEndTime = segment.offset + segment.duration
            return (
                segment.offset <= params.endTime! &&
                segmentEndTime >= params.startTime!
            )
        })
    } else {
        selectedSegments = transcript.filter((segment) => {
            const segmentEndTime = segment.offset + segment.duration
            return (
                segment.offset <= params.startTime! &&
                segmentEndTime >= params.startTime!
            )
        })

        if (selectedSegments.length === 0) {
            const firstFollowingSegment = transcript.find(
                (segment) => segment.offset >= params.startTime!,
            )
            if (firstFollowingSegment) {
                selectedSegments = [firstFollowingSegment]
            }
        }

        if (selectedSegments.length === 0) {
            selectedSegments = transcript.slice(-1)
        }
    }

    const transcriptText = youtubeSegmentsToText(
        params.maxSegments != null
            ? selectedSegments.slice(0, params.maxSegments)
            : selectedSegments,
    ).trim()

    return transcriptText.length > 0 ? transcriptText : null
}

export function resolveMediaRangeTextFromYoutubeEntity(params: {
    entity: Partial<YoutubeVideoLikeContentEntity> | null | undefined
    startTime?: number | null
    endTime?: number | null
    maxSegments?: number
}): string | null {
    const startTime = normalizeMediaRangeTime(params.startTime)
    const endTime = normalizeMediaRangeTime(params.endTime)
    const preferredTranscript = getYoutubePreferredTranscript(params.entity)

    return extractMediaRangeTranscriptText({
        transcript: preferredTranscript?.value,
        startTime,
        endTime,
        maxSegments: params.maxSegments,
    })
}
