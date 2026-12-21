import type {
    SpeakerIdentityCandidate,
    SpeakerIdsMap,
    VideoTranscriptMap,
} from '../../page-interactions/types'

function normalizeSpeakerName(candidate: SpeakerIdentityCandidate): string {
    return candidate.name?.trim() ?? ''
}

export function resolveSpeakerNameFromSpeakerIds(
    speakerIds: SpeakerIdsMap | null | undefined,
    speakerId: string | null | undefined,
): string | null {
    const normalizedSpeakerId = speakerId?.trim()
    if (!speakerIds || !normalizedSpeakerId) {
        return null
    }

    const candidates = speakerIds[normalizedSpeakerId]?.candidates ?? []
    for (const candidate of candidates) {
        const name = normalizeSpeakerName(candidate)
        if (name.length > 0) {
            return name
        }
    }

    return null
}

export function resolveTranscriptSpeakerName(
    transcript: VideoTranscriptMap | null | undefined,
    speakerId: string | null | undefined,
): string | null {
    return resolveSpeakerNameFromSpeakerIds(transcript?.speakerIds, speakerId)
}
