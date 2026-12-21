import type {
    MediaEntry,
    VideoMediaEntry,
} from '@app/common/features/page-interactions/types'
import { isTranscriptBodyRef } from '@app/common/features/content-bodies/utils'

export function preserveLatestVideoEnrichment<T extends MediaEntry>(params: {
    latestMedia: readonly MediaEntry[]
    nextMedia: T[]
}): T[] {
    const latestVideos = params.latestMedia.filter(
        (entry): entry is VideoMediaEntry => entry.type === 'video',
    )
    let videoIndex = 0

    return params.nextMedia.map((entry) => {
        if (entry.type !== 'video') return entry
        const latestVideo = latestVideos[videoIndex++]
        if (!latestVideo) return entry

        return {
            ...entry,
            ...(latestVideo.audio_url
                ? { audio_url: latestVideo.audio_url }
                : {}),
            ...(hasPreservableVideoTranscript(latestVideo)
                ? {
                      transcript: latestVideo.transcript,
                      transcript_ref: latestVideo.transcript_ref,
                  }
                : {}),
            ...(latestVideo.transcript_status
                ? { transcript_status: latestVideo.transcript_status }
                : {}),
            ...(latestVideo.transcript_error
                ? { transcript_error: latestVideo.transcript_error }
                : {}),
            ...(!entry.summary_data && latestVideo.summary_data
                ? { summary_data: latestVideo.summary_data }
                : {}),
        }
    })
}

function hasPreservableVideoTranscript(video: VideoMediaEntry): boolean {
    if (
        video.transcript_status === 'empty' ||
        video.transcript_status === 'unavailable' ||
        video.transcript_status === 'failed'
    )
        return true
    if (isTranscriptBodyRef(video.transcript_ref)) return true

    const transcript = video.transcript
    return (
        !!transcript &&
        typeof transcript === 'object' &&
        Object.values(transcript).some(
            (segments) => Array.isArray(segments) && segments.length > 0,
        )
    )
}
