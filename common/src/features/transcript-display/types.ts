export interface TranscriptSegment {
    offset: string | number
    text: string
    duration: number
    speakerId?: string
}

export type SpeakerIdentityConfidence = 'high' | 'medium' | 'low'

export interface SpeakerIdentitySocialHandle {
    platform?: string
    handle: string
    url?: string
}

export interface SpeakerIdentityCandidate {
    name?: string
    social_handles?: SpeakerIdentitySocialHandle[]
    organization?: string
    background?: string
    confidence?: SpeakerIdentityConfidence
    evidence?: string
    rationale?: string
}

export interface SpeakerIdentityCandidates {
    candidates: SpeakerIdentityCandidate[]
}

export type SpeakerIdsMap = Record<string, SpeakerIdentityCandidates>
