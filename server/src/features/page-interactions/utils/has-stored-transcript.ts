import { transcriptRefHasSegments } from '@app/common/features/content-bodies/utils'

export function hasStoredTranscript(
    transcript: Record<string, unknown> | undefined,
): boolean {
    if (!transcript) {
        return false
    }

    return Object.values(transcript).some(
        (segments) => Array.isArray(segments) && segments.length > 0,
    )
}

// A media entry's transcript is stored when it is loaded inline with
// segments or kept in object storage behind `transcript_ref`.
export function mediaEntryHasStoredTranscript(
    entry: Record<string, unknown> | null | undefined,
): boolean {
    const transcript = entry?.transcript
    return (
        hasStoredTranscript(
            transcript &&
                typeof transcript === 'object' &&
                !Array.isArray(transcript)
                ? (transcript as Record<string, unknown>)
                : undefined,
        ) || transcriptRefHasSegments(entry?.transcript_ref)
    )
}
