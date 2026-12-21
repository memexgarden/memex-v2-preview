import type { TranscriptSegment } from '../types'
import { decodeHTML } from '../../../utils/html-utils'

export interface ClusteredTranscriptSegment {
    offset: number
    duration: number
    text: string
}

export interface ClusterTranscriptOptions {
    transcript: TranscriptSegment[]
    minDuration: number
    maxDuration: number
    startTime?: number
    endTime?: number
}

export type TranscriptClusterDurationBounds = Pick<
    ClusterTranscriptOptions,
    'minDuration' | 'maxDuration'
>

const LONG_TRANSCRIPT_CLUSTER_DURATION_BOUNDS: TranscriptClusterDurationBounds =
    {
        minDuration: 25,
        maxDuration: 40,
    }

const SHORT_TRANSCRIPT_CLUSTER_DURATION_BOUNDS: TranscriptClusterDurationBounds =
    {
        minDuration: 10,
        maxDuration: 20,
    }

const SHORT_TRANSCRIPT_DURATION_THRESHOLD_SECONDS = 10 * 60

const getTranscriptDurationSeconds = (transcript: TranscriptSegment[]) =>
    transcript.reduce((maxEndTime, segment) => {
        const offset = Number(segment.offset ?? segment.start) || 0
        const duration = Number(segment.duration) || 0

        return Math.max(maxEndTime, offset + duration)
    }, 0)

export const getTranscriptClusterDurationBounds = (
    transcript: TranscriptSegment[],
): TranscriptClusterDurationBounds =>
    getTranscriptDurationSeconds(transcript) <
    SHORT_TRANSCRIPT_DURATION_THRESHOLD_SECONDS
        ? SHORT_TRANSCRIPT_CLUSTER_DURATION_BOUNDS
        : LONG_TRANSCRIPT_CLUSTER_DURATION_BOUNDS

/**
 * Determine where punctuation appears once the minDuration constraint is met.
 */
const findPunctuationSplitIndex = (
    groupDuration: number,
    segDuration: number,
    minDuration: number = 25,
    maxDuration: number = 40,
    segText: string,
): number | null => {
    const meetsMin = groupDuration >= minDuration
    const reachesMin = groupDuration + segDuration >= minDuration

    if (!meetsMin && !reachesMin) return null

    const timeUntilMin = minDuration - groupDuration
    const searchStart =
        meetsMin || segDuration === 0
            ? 0
            : Math.floor((timeUntilMin / segDuration) * segText.length)

    if (searchStart >= segText.length) return null

    const match = segText.slice(searchStart).match(/[.?!]/)
    if (!match || match.index === undefined) return null

    const absoluteIdx = searchStart + match.index + 1 // include punctuation
    const splitTime =
        segDuration > 0 ? (absoluteIdx / segText.length) * segDuration : 0

    return groupDuration + splitTime <= maxDuration ? absoluteIdx : null
}

/**
 * Determine where to split when exceeding maxDuration, using whitespace only.
 */
const findMaxDurationSplitIndex = (
    groupDuration: number,
    segDuration: number,
    maxDuration: number,
    segText: string,
): number | null => {
    if (groupDuration + segDuration <= maxDuration) return null

    const timeUntilMax = maxDuration - groupDuration
    let rawSplitIndex =
        segDuration > 0
            ? Math.floor((timeUntilMax / segDuration) * segText.length)
            : 0

    if (rawSplitIndex < 0) rawSplitIndex = 0
    if (rawSplitIndex > segText.length) rawSplitIndex = segText.length

    const textBeforeLimit = segText.slice(0, rawSplitIndex)
    const lastWhitespaceMatch = textBeforeLimit.match(/\s+\S*$/)
    if (lastWhitespaceMatch?.index !== undefined) {
        return lastWhitespaceMatch.index
    }

    if (groupDuration > 0) return 0

    const nextWhitespaceMatch = segText.slice(rawSplitIndex).match(/\s/)
    if (nextWhitespaceMatch?.index !== undefined) {
        return rawSplitIndex + nextWhitespaceMatch.index
    }

    return segText.length
}

const getSplitIndex = (
    groupDuration: number,
    segDuration: number,
    minDuration: number,
    maxDuration: number,
    segText: string,
): number | null =>
    findPunctuationSplitIndex(
        groupDuration,
        segDuration,
        minDuration,
        maxDuration,
        segText,
    ) ??
    findMaxDurationSplitIndex(groupDuration, segDuration, maxDuration, segText)

/**
 * Groups transcript segments and prefers to split at punctuation marks.
 * A group can end before the minimum duration if the transcript ends or
 * the next segment would exceed the maximum and has no usable split.
 *
 * @param options.minDuration - Target minimum duration in seconds
 * @param options.maxDuration - Maximum duration (in seconds) for each cluster
 */
export function clusterTranscript(
    options: ClusterTranscriptOptions,
): ClusteredTranscriptSegment[] {
    const { transcript, minDuration, maxDuration, startTime, endTime } = options

    const processed = transcript
        .map((seg) => ({
            ...seg,
            text: decodeHTML(seg.text),
            duration: Number(seg.duration) || 0,
            offset: Number(seg.offset ?? seg.start) || 0,
        }))
        .filter((t) => {
            if (startTime !== undefined && t.offset < startTime) return false
            if (endTime !== undefined && t.offset > endTime) return false
            return true
        })
        .sort((a, b) => a.offset - b.offset)

    const grouped: ClusteredTranscriptSegment[] = []
    const pending = [...processed]

    while (pending.length > 0) {
        const firstSeg = pending[0]
        const groupStartOffset = firstSeg.offset
        let groupEndOffset = groupStartOffset
        let groupText = ''
        let groupDuration = 0
        let didMutatePendingInIteration = false

        const consumeCurrentPending = (duration = pending[0].duration) => {
            const segment = pending[0]
            groupEndOffset = Math.max(groupEndOffset, segment.offset + duration)
            pending.shift()
            didMutatePendingInIteration = true
        }

        while (pending.length > 0) {
            const seg = pending[0]
            const segText = seg.text
            const segDuration = seg.duration

            const splitIndex = getSplitIndex(
                groupDuration,
                segDuration,
                minDuration,
                maxDuration,
                segText,
            )

            if (splitIndex === null) {
                groupText += (groupText ? ' ' : '') + segText
                groupDuration += segDuration
                consumeCurrentPending()
                continue
            }

            if (splitIndex <= 0) {
                if (groupText.trim().length === 0) {
                    // Ensure forward progress for pathological segment splits.
                    groupText = segText
                    consumeCurrentPending()
                }
                break
            }

            if (splitIndex >= segText.length) {
                groupText += (groupText ? ' ' : '') + segText
                consumeCurrentPending()
                break
            }

            const part1 = segText.substring(0, splitIndex)
            const part2 = segText.substring(splitIndex).trim()
            const fraction =
                segText.length > 0 ? splitIndex / segText.length : 0
            const part1Duration = segDuration * fraction

            groupText += (groupText ? ' ' : '') + part1
            consumeCurrentPending(part1Duration)
            if (part2.length > 0) {
                const part2Duration = segDuration - part1Duration
                const part2Offset = seg.offset + part1Duration
                pending.unshift({
                    ...seg,
                    text: part2,
                    duration: part2Duration,
                    offset: part2Offset,
                })
            }
            break
        }

        if (groupText.trim().length > 0) {
            grouped.push({
                offset: groupStartOffset,
                duration: groupEndOffset - groupStartOffset,
                text: groupText.trim(),
            })
        }

        if (!didMutatePendingInIteration && pending.length > 0) {
            // Last-resort guard: never allow an outer-iteration no-op loop.
            const forcedSegment = pending.shift()
            if (forcedSegment?.text.trim().length) {
                grouped.push({
                    offset: forcedSegment.offset,
                    duration: forcedSegment.duration,
                    text: forcedSegment.text.trim(),
                })
            }
        }
    }

    return grouped
}
