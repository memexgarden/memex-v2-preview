import type {
    SpeakerIdsMap,
    TweetContentEntity,
    VideoMediaEntry,
} from '../../page-interactions/types'
import type { TranscriptSegment } from '../../youtube/types'
import {
    normalizeLocalizedTranscriptMap,
    selectPreferredLocalizedTranscriptValue,
} from '@app/common/utils/localized-metadata'
import { extractTwitterVideoMediaEntries } from './media'

type TranscriptCarrier = Pick<VideoMediaEntry, 'transcript'>

export type TwitterVideoTranscriptGroup = {
    language: string
    segments: TranscriptSegment[]
    videoIndex: number
    speakerIds?: SpeakerIdsMap
}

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

function toFiniteNumber(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value
    }
    if (typeof value === 'string' && value.trim().length > 0) {
        const parsed = Number(value)
        if (Number.isFinite(parsed)) {
            return parsed
        }
    }
    return null
}

function normalizeTranscriptLanguage(language: string): string {
    const normalized = language.trim().toLowerCase().replace(/_/g, '-')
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

function toTranscriptSegments(
    transcript: TranscriptCarrier['transcript'],
    requestedLanguage: string,
): { language: string; segments: TranscriptSegment[] } | null {
    const localized = normalizeLocalizedTranscriptMap(transcript, {
        defaultLanguage: requestedLanguage,
    })
    const selected = selectPreferredLocalizedTranscriptValue(
        localized,
        requestedLanguage,
    )
    if (!selected) {
        return null
    }

    const segments = selected.value
        .map((segment) => {
            const offset = toFiniteNumber(segment.offset)
            const start = toFiniteNumber(
                (segment as { start?: unknown }).start ?? segment.offset,
            )
            const duration = toFiniteNumber(segment.duration)

            return {
                text: segment.text,
                start: start ?? offset ?? 0,
                offset: offset ?? start ?? 0,
                duration: duration ?? 0,
                ...(segment.speakerId ? { speakerId: segment.speakerId } : {}),
            } satisfies TranscriptSegment
        })
        .filter((segment) => segment.text.trim().length > 0)

    if (!segments.length) {
        return null
    }

    return {
        language: normalizeTranscriptLanguage(selected.language),
        segments,
        ...(localized.speakerIds ? { speakerIds: localized.speakerIds } : {}),
    }
}

export function extractTwitterVideoTranscriptGroups(
    media: TweetContentEntity['media'] | unknown,
    requestedLanguage: string = 'en',
): TwitterVideoTranscriptGroup[] {
    return extractTwitterVideoMediaEntries(media).flatMap(
        (video, videoIndex) => {
            if (!video || typeof video !== 'object') {
                return []
            }

            const transcriptGroup = toTranscriptSegments(
                (video as TranscriptCarrier).transcript,
                requestedLanguage,
            )
            if (!transcriptGroup) {
                return []
            }

            return [
                {
                    ...transcriptGroup,
                    videoIndex,
                },
            ]
        },
    )
}

export function flattenTwitterVideoTranscriptText(
    media: TweetContentEntity['media'] | unknown,
    requestedLanguage: string = 'en',
): string {
    return extractTwitterVideoTranscriptGroups(media, requestedLanguage)
        .flatMap((group) =>
            group.segments.map((segment) => segment.text.trim()),
        )
        .filter((segment) => segment.length > 0)
        .join(' ')
        .trim()
}
