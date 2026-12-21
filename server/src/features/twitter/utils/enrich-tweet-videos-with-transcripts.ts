import type {
    TweetYoutubeMediaEntry,
    VideoMediaEntry,
} from '@app/common/features/page-interactions/types'
import {
    normalizeTwitterMediaEntries,
    extractTwitterVideoMediaEntries,
} from '@app/common/features/twitter/utils/media'
import type { TranscriptSegment } from '@app/common/features/transcript-display/types'
import { extractYoutubeIdFromUrl } from '@app/common/utils/url-utils/youtube-url'
import { getTwitterBroadcastId } from '@app/common/features/twitter/utils/broadcasts'
import type { TwitterContentEnrichmentCollaborators } from '../content-enrichment'
import { hasTwitterVideoTranscript } from './has-twitter-video-transcript'
import {
    isHlsUrl,
    isPreferredTwitterTranscriptHlsUrl,
    isTwitterDirectVideoHlsPlaylistUrl,
} from './transcript-source-urls'

type MediaTranscriptionResponse = Parameters<
    Parameters<
        TwitterContentEnrichmentCollaborators['transcribeMediaUrlCandidatesWithBilling']
    >[0]['mapResult']
>[0]

const TRANSCRIPT_LANGUAGE_ALIAS_TO_ISO: Record<string, string> = {
    ar: 'ar',
    arabic: 'ar',
    de: 'de',
    german: 'de',
    en: 'en',
    eng: 'en',
    english: 'en',
    es: 'es',
    espanol: 'es',
    fr: 'fr',
    french: 'fr',
    hi: 'hi',
    hindi: 'hi',
    id: 'id',
    indonesian: 'id',
    it: 'it',
    italian: 'it',
    ja: 'ja',
    japanese: 'ja',
    ko: 'ko',
    korean: 'ko',
    nl: 'nl',
    dutch: 'nl',
    pl: 'pl',
    polish: 'pl',
    pt: 'pt',
    portuguese: 'pt',
    ru: 'ru',
    russian: 'ru',
    tr: 'tr',
    turkish: 'tr',
    vi: 'vi',
    vietnamese: 'vi',
    zh: 'zh',
    chinese: 'zh',
    mandarin: 'zh',
}

function normalizeTranscriptLanguage(language?: string): string {
    const normalized = language?.trim().toLowerCase().replace(/_/g, '-') ?? ''
    if (!normalized) {
        return 'en'
    }

    const directMatch = TRANSCRIPT_LANGUAGE_ALIAS_TO_ISO[normalized]
    if (directMatch) {
        return directMatch
    }

    const baseLanguage = normalized.split('-')[0]
    if (!baseLanguage) {
        return 'en'
    }

    const baseMatch = TRANSCRIPT_LANGUAGE_ALIAS_TO_ISO[baseLanguage]
    if (baseMatch) {
        return baseMatch
    }

    return /^[a-z]{2,3}$/.test(baseLanguage) ? baseLanguage : normalized
}

export function mapTranscriptSegments(
    transcription: MediaTranscriptionResponse,
): Record<string, TranscriptSegment[]> | null {
    const language = normalizeTranscriptLanguage(
        transcription.transcription_info?.language,
    )
    const segments = (transcription.segments ?? [])
        .map((segment) => ({
            text: segment.text,
            offset: segment.start,
            duration: Math.max(0, segment.end - segment.start),
            ...(segment.speakerId ? { speakerId: segment.speakerId } : {}),
        }))
        .filter((segment) => segment.text.trim().length > 0)

    if (!segments.length) {
        const fullText = transcription.text?.trim()
        if (fullText) {
            return {
                [language]: [
                    {
                        text: fullText,
                        offset: 0,
                        duration: 0,
                    },
                ],
            }
        }
    }

    return segments.length > 0 ? { [language]: segments } : null
}

export function mapEmptyTranscriptSegments(
    transcription: MediaTranscriptionResponse,
): Record<string, TranscriptSegment[]> {
    const language = normalizeTranscriptLanguage(
        transcription.transcription_info?.language,
    )

    return {
        [language]: [],
    }
}

export function transcriptHasSpeakerIds(
    transcript: VideoMediaEntry['transcript'] | undefined,
): boolean {
    return Boolean(
        transcript?.speakerIds && Object.keys(transcript.speakerIds).length > 0,
    )
}

export function transcriptHasSegmentSpeakerIds(
    transcript: VideoMediaEntry['transcript'] | undefined,
): boolean {
    if (!transcript || typeof transcript !== 'object') {
        return false
    }

    return Object.entries(transcript).some(
        ([language, segments]) =>
            language !== 'speakerIds' &&
            Array.isArray(segments) &&
            segments.some((segment) => Boolean(segment.speakerId?.trim())),
    )
}

export function isMissingAudioProviderError(
    transcription: MediaTranscriptionResponse | null | undefined,
): boolean {
    return transcription?.provider_error?.code === 'MISSING_AUDIO_STREAM'
}

export function normalizeTranscriptionErrorMessage(error: unknown): string {
    if (error instanceof Error && error.message.trim().length > 0) {
        return error.message.trim()
    }

    const message = String(error).trim()
    return message.length > 0 ? message : 'Unknown transcription error'
}

export function hasTranscript(video: VideoMediaEntry): boolean {
    return hasTwitterVideoTranscript(video)
}

export function resolveStoredAudioUrl(params: {
    existingAudioUrl?: string
    usedTranscriptUrl?: string
}): string | undefined {
    const existingAudioUrl = params.existingAudioUrl?.trim()
    const usedTranscriptUrl = params.usedTranscriptUrl?.trim()

    if (isPreferredTwitterTranscriptHlsUrl(existingAudioUrl)) {
        return existingAudioUrl
    }
    if (isPreferredTwitterTranscriptHlsUrl(usedTranscriptUrl)) {
        return usedTranscriptUrl
    }
    if (
        existingAudioUrl &&
        !isTwitterDirectVideoHlsPlaylistUrl(existingAudioUrl)
    ) {
        return existingAudioUrl
    }
    if (usedTranscriptUrl) {
        return usedTranscriptUrl
    }
    return existingAudioUrl || usedTranscriptUrl
}

export function getTwitterTranscriptSourceUrl(
    video: VideoMediaEntry,
    transcriptSourceUrlsByVideoKey?: Record<string, string>,
): string | undefined {
    return getTwitterTranscriptSourceCandidates(
        video,
        transcriptSourceUrlsByVideoKey,
    )[0]
}

export function getTwitterTranscriptSourceCandidates(
    video: VideoMediaEntry,
    transcriptSourceUrlsByVideoKey?: Record<string, string>,
): string[] {
    const key = video.thumbnail?.original_url ?? video.original_url
    const mappedTranscriptSourceUrl = key
        ? transcriptSourceUrlsByVideoKey?.[key]
        : undefined
    const mappedCandidate = mappedTranscriptSourceUrl?.trim()
    const audioCandidate = video.audio_url?.trim()
    const originalCandidate = video.original_url?.trim()

    const hlsCandidates = [
        mappedCandidate,
        audioCandidate,
        originalCandidate,
    ].filter((candidate): candidate is string =>
        isPreferredTwitterTranscriptHlsUrl(candidate),
    )

    const nonHlsCandidates = [
        originalCandidate,
        mappedCandidate,
        audioCandidate,
    ].filter(
        (candidate): candidate is string => !!candidate && !isHlsUrl(candidate),
    )

    const directVideoHlsCandidates = [
        mappedCandidate,
        audioCandidate,
        originalCandidate,
    ].filter((candidate): candidate is string =>
        isTwitterDirectVideoHlsPlaylistUrl(candidate),
    )

    return [
        ...new Set(
            [
                ...hlsCandidates,
                ...nonHlsCandidates,
                ...directVideoHlsCandidates,
            ].filter((candidate) => !getTwitterBroadcastId(candidate)),
        ),
    ]
}

function getYoutubeVideoIdFromSourceCandidates(
    candidates: string[],
): string | undefined {
    for (const candidate of candidates) {
        const youtubeId = extractYoutubeIdFromUrl(candidate)
        if (youtubeId) {
            return youtubeId
        }
    }

    return undefined
}

export type EnrichedTwitterVideoEntry = VideoMediaEntry | TweetYoutubeMediaEntry

export type TwitterSpeakerContext = {
    title?: string | null
    text?: string | null
    authorName?: string | null
    authorHandle?: string | null
    mentionedProfiles?: Array<{
        name?: string | null
        handle?: string | null
    }>
}

export function hasMissingTwitterVideoTranscripts(
    videos?: VideoMediaEntry[] | unknown,
): boolean {
    const normalizedMedia = normalizeTwitterMediaEntries({ media: videos })
    const normalizedVideos = extractTwitterVideoMediaEntries({
        media: normalizedMedia,
    })
    const hasVideosMissingTranscript = normalizedVideos.some(
        (video) =>
            !hasTranscript(video) &&
            video.transcript_status !== 'empty' &&
            video.transcript_status !== 'unavailable' &&
            (video.transcript_status !== 'failed' ||
                getTwitterBroadcastId(video.original_url) != null) &&
            (getTwitterBroadcastId(video.original_url) != null ||
                !!getTwitterTranscriptSourceUrl(video)?.trim().length),
    )
    if (hasVideosMissingTranscript) {
        return true
    }

    return normalizedMedia.some(
        (entry) =>
            entry.type === 'youtube' &&
            !!entry.original_url?.trim().length &&
            !entry.asset_id?.trim().length,
    )
}
