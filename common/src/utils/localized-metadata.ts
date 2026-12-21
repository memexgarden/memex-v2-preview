import type {
    SpeakerIdsMap,
    TranscriptSegment as DisplayTranscriptSegment,
} from '@app/common/features/transcript-display/types'

export type LocalizedSummaryMap = Record<string, string>
export type LocalizedTranscriptMap = {
    [language: string]: DisplayTranscriptSegment[] | SpeakerIdsMap | undefined
    en?: DisplayTranscriptSegment[]
    speakerIds?: SpeakerIdsMap
}

const DEFAULT_LANGUAGE = 'en'
const RESERVED_TRANSCRIPT_ROOT_KEYS = new Set(['speakerIds'])

function normalizeLanguageKey(
    language: string | null | undefined,
): string | null {
    if (typeof language !== 'string') {
        return null
    }
    const normalized = language.trim().toLowerCase()
    return normalized.length > 0 ? normalized : null
}

function normalizeDuration(value: unknown): number {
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

function normalizeOffset(value: unknown): string | number {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value
    }
    if (typeof value === 'string' && value.trim().length > 0) {
        const parsed = Number(value)
        return Number.isFinite(parsed) ? parsed : value
    }
    return 0
}

export function normalizeTranscriptSegmentsForStorage(
    value: unknown,
): DisplayTranscriptSegment[] | null {
    if (!Array.isArray(value)) {
        return null
    }

    const segments: DisplayTranscriptSegment[] = []
    for (const item of value) {
        if (!item || typeof item !== 'object') {
            continue
        }
        const segment = item as Record<string, unknown>
        if (typeof segment.text !== 'string' || segment.text.trim() === '') {
            continue
        }
        segments.push({
            text: segment.text,
            offset: normalizeOffset(segment.offset ?? segment.start),
            duration: normalizeDuration(segment.duration),
            ...(typeof segment.speakerId === 'string' &&
            segment.speakerId.trim().length > 0
                ? { speakerId: segment.speakerId.trim() }
                : {}),
        })
    }

    return segments.length > 0 ? segments : null
}

function extractTranscriptSegmentsFromUnknown(
    value: unknown,
): DisplayTranscriptSegment[] | null {
    if (Array.isArray(value)) {
        return normalizeTranscriptSegmentsForStorage(value)
    }
    if (!value || typeof value !== 'object') {
        return null
    }

    const record = value as Record<string, unknown>
    const transcript = normalizeTranscriptSegmentsForStorage(record.transcript)
    if (transcript) {
        return transcript
    }
    return normalizeTranscriptSegmentsForStorage(record.segments)
}

export function normalizeLocalizedSummaryMap(
    value: unknown,
    options?: { defaultLanguage?: string },
): LocalizedSummaryMap {
    const defaultLanguage =
        normalizeLanguageKey(options?.defaultLanguage) ?? DEFAULT_LANGUAGE

    if (typeof value === 'string') {
        return value.trim().length > 0 ? { [defaultLanguage]: value } : {}
    }

    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return {}
    }

    const out: LocalizedSummaryMap = {}
    for (const [key, rawValue] of Object.entries(
        value as Record<string, unknown>,
    )) {
        const normalizedKey = normalizeLanguageKey(key)
        if (
            !normalizedKey ||
            typeof rawValue !== 'string' ||
            rawValue.trim() === ''
        ) {
            continue
        }
        out[normalizedKey] = rawValue
    }

    return out
}

export function normalizeLocalizedTranscriptMap(
    value: unknown,
    options?: { defaultLanguage?: string },
): LocalizedTranscriptMap {
    const defaultLanguage =
        normalizeLanguageKey(options?.defaultLanguage) ?? DEFAULT_LANGUAGE
    const fallbackSegments = extractTranscriptSegmentsFromUnknown(value)
    if (Array.isArray(value) && fallbackSegments) {
        return { [defaultLanguage]: fallbackSegments }
    }

    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return {}
    }

    const record = value as Record<string, unknown>
    const out: LocalizedTranscriptMap = fallbackSegments
        ? { [defaultLanguage]: fallbackSegments }
        : {}
    if (record.speakerIds && typeof record.speakerIds === 'object') {
        out.speakerIds = record.speakerIds as SpeakerIdsMap
    }
    if (fallbackSegments) {
        return out
    }

    for (const [key, rawValue] of Object.entries(record)) {
        if (RESERVED_TRANSCRIPT_ROOT_KEYS.has(key)) {
            continue
        }
        const normalizedKey = normalizeLanguageKey(key)
        if (!normalizedKey) {
            continue
        }
        const segments = extractTranscriptSegmentsFromUnknown(rawValue)
        if (!segments) {
            continue
        }
        out[normalizedKey] = segments
    }

    return out
}

export function getLocalizedTranscriptLanguageKeys(
    localizedMap: LocalizedTranscriptMap | null | undefined,
): string[] {
    if (!localizedMap) {
        return []
    }

    return Object.entries(localizedMap)
        .filter(
            ([key, value]) =>
                !RESERVED_TRANSCRIPT_ROOT_KEYS.has(key) && Array.isArray(value),
        )
        .map(([key]) => key)
}

export function getLocalizedTranscriptSegments(
    localizedMap: LocalizedTranscriptMap | null | undefined,
    language: string | null | undefined,
): DisplayTranscriptSegment[] | undefined {
    if (!localizedMap || !language) {
        return undefined
    }

    const value = localizedMap[language]
    return Array.isArray(value) ? value : undefined
}

export function selectPreferredLocalizedTranscriptValue(
    localizedMap: LocalizedTranscriptMap | null | undefined,
    requestedLanguage?: string,
): { language: string; value: DisplayTranscriptSegment[] } | null {
    const key = selectPreferredLanguageKey(localizedMap, requestedLanguage)
    if (!key) {
        return null
    }

    const value = getLocalizedTranscriptSegments(localizedMap, key)
    if (!value) {
        return null
    }

    return { language: key, value }
}

export function hasLocalizedTranscriptSegments(value: unknown): boolean {
    const localized = normalizeLocalizedTranscriptMap(value)
    return getLocalizedTranscriptLanguageKeys(localized).some((key) => {
        const segments = localized[key]
        return Array.isArray(segments) && segments.length > 0
    })
}

export function selectPreferredLanguageKey<T>(
    localizedMap: Record<string, T> | null | undefined,
    requestedLanguage?: string,
): string | null {
    if (!localizedMap) {
        return null
    }

    const keys = Object.keys(localizedMap).filter(
        (key) =>
            key.trim().length > 0 && !RESERVED_TRANSCRIPT_ROOT_KEYS.has(key),
    )
    if (keys.length === 0) {
        return null
    }

    const normalizedKeys = new Map(keys.map((key) => [key.toLowerCase(), key]))
    const normalizedRequested = normalizeLanguageKey(requestedLanguage)

    if (normalizedRequested && normalizedKeys.has(normalizedRequested)) {
        return normalizedKeys.get(normalizedRequested) ?? null
    }

    if (normalizedRequested && normalizedRequested.includes('-')) {
        const baseLanguage = normalizedRequested.split('-')[0]
        if (baseLanguage && normalizedKeys.has(baseLanguage)) {
            return normalizedKeys.get(baseLanguage) ?? null
        }
    }

    if (normalizedKeys.has(DEFAULT_LANGUAGE)) {
        return normalizedKeys.get(DEFAULT_LANGUAGE) ?? null
    }

    return keys[0] ?? null
}

export function selectPreferredLocalizedValue<T>(
    localizedMap: Record<string, T> | null | undefined,
    requestedLanguage?: string,
): { language: string; value: T } | null {
    const key = selectPreferredLanguageKey(localizedMap, requestedLanguage)
    if (!key || !localizedMap) {
        return null
    }

    const value = localizedMap[key]
    if (value == null) {
        return null
    }

    return { language: key, value }
}

export function flattenLocalizedSummaryText(value: unknown): string {
    const localized = normalizeLocalizedSummaryMap(value)
    return Object.values(localized).join(' ').trim()
}

export function flattenLocalizedTranscriptText(value: unknown): string {
    const localized = normalizeLocalizedTranscriptMap(value)
    const texts: string[] = []
    for (const segments of Object.values(localized)) {
        if (!Array.isArray(segments)) {
            continue
        }
        for (const segment of segments) {
            if (segment.text.trim().length > 0) {
                texts.push(segment.text)
            }
        }
    }
    return texts.join(' ').trim()
}
