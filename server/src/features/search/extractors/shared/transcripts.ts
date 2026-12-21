import { clusterTranscript } from '@app/common/features/youtube/utils/cluster-transcript'
import type { TranscriptSegment } from '@app/common/features/youtube/types'

export type TranscriptGroup = {
    language: string
    segments: TranscriptSegment[]
}

export function clusterTranscriptGroups(groups: TranscriptGroup[]): string[] {
    return groups.flatMap((group) =>
        clusterTranscript({
            transcript: group.segments,
            minDuration: 25,
            maxDuration: 40,
        }).map((cluster) => cluster.text),
    )
}
