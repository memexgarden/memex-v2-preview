import type { TwitterBotMentionIntent } from '../types'

const CHAPTER_KEYWORDS = ['chapter', 'chapters', 'chapterize', 'timestamps']
const SUMMARY_KEYWORDS = ['tldr', 'tl;dr', 'summarize', 'summary']
const TRANSCRIPT_KEYWORDS = [
    'transcribe',
    'transcript',
    'translate',
    'translation',
]
const FALLBACK_LANGUAGE_ALIASES: Record<string, string> = {
    arabic: 'Arabic',
    ar: 'Arabic',
    chinese: 'Chinese',
    mandarin: 'Chinese',
    zh: 'Chinese',
    dutch: 'Dutch',
    nl: 'Dutch',
    english: 'English',
    eng: 'English',
    en: 'English',
    french: 'French',
    fr: 'French',
    german: 'German',
    de: 'German',
    hindi: 'Hindi',
    hi: 'Hindi',
    indonesian: 'Indonesian',
    bahasa: 'Indonesian',
    id: 'Indonesian',
    italian: 'Italian',
    it: 'Italian',
    japanese: 'Japanese',
    ja: 'Japanese',
    korean: 'Korean',
    ko: 'Korean',
    polish: 'Polish',
    pl: 'Polish',
    portuguese: 'Portuguese',
    português: 'Portuguese',
    pt: 'Portuguese',
    russian: 'Russian',
    ru: 'Russian',
    spanish: 'Spanish',
    espanol: 'Spanish',
    español: 'Spanish',
    es: 'Spanish',
    turkish: 'Turkish',
    tr: 'Turkish',
    vietnamese: 'Vietnamese',
    vietnam: 'Vietnamese',
    vi: 'Vietnamese',
}

type MentionCommandParsePayload = {
    intent?: unknown
    language?: unknown
    languageCode?: unknown
}

export type DetectedMentionCommand = {
    intent: TwitterBotMentionIntent
    outputLanguage: string
}

function normalizeWhitespace(value: string): string {
    return value.replace(/\s+/g, ' ').trim()
}

function extractJsonObject(content: string): string | null {
    const start = content.indexOf('{')
    const end = content.lastIndexOf('}')

    if (start === -1 || end === -1 || end <= start) {
        return null
    }

    return content.slice(start, end + 1)
}

export function stripLeadingMentions(text: string): string {
    return normalizeWhitespace(text.replace(/(^|\s)@\w+/g, ' '))
}

export function isBareAnnotateMention(
    text: string,
    botHandle: string,
): boolean {
    const normalizedHandle = botHandle.trim().replace(/^@+/, '')
    if (!normalizedHandle) {
        return false
    }

    const escapedHandle = normalizedHandle.replace(
        /[.*+?^${}()|[\]\\]/g,
        '\\$&',
    )
    const botMentionPattern = new RegExp(
        `(^|\\s)@${escapedHandle}(?=\\s|$)`,
        'gi',
    )

    return text.replace(botMentionPattern, ' ').trim().length === 0
}

export function normalizeOutputLanguage(
    value: string | null | undefined,
): string {
    if (!value) {
        return 'English'
    }

    const normalized = normalizeWhitespace(value)
    if (!normalized) {
        return 'English'
    }

    const aliasMatch = FALLBACK_LANGUAGE_ALIASES[normalized.toLowerCase()]
    if (typeof aliasMatch === 'string') {
        return aliasMatch
    }

    return normalized
}

function parseIntent(value: unknown): TwitterBotMentionIntent | null {
    if (value === 'translate') {
        return 'transcript'
    }

    return value === 'summary' ||
        value === 'transcript' ||
        value === 'chapters' ||
        value === 'ignored'
        ? value
        : null
}

function detectFallbackIntent(text: string): TwitterBotMentionIntent {
    const normalizedText = stripLeadingMentions(text).toLowerCase()

    if (CHAPTER_KEYWORDS.some((keyword) => normalizedText.includes(keyword))) {
        return 'chapters'
    }

    if (SUMMARY_KEYWORDS.some((keyword) => normalizedText.includes(keyword))) {
        return 'summary'
    }

    if (
        TRANSCRIPT_KEYWORDS.some((keyword) => normalizedText.includes(keyword))
    ) {
        return 'transcript'
    }

    return 'ignored'
}

export function detectMentionIntent(text: string): TwitterBotMentionIntent {
    return detectFallbackIntent(text)
}

function detectFallbackLanguage(text: string): string {
    const normalizedText = stripLeadingMentions(text)
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    const tokens = normalizedText
        .split(/\s+/)
        .map((token) => token.trim())
        .filter((token) => token.length > 0)

    for (const token of tokens) {
        const language = FALLBACK_LANGUAGE_ALIASES[token]
        if (typeof language === 'string') {
            return language
        }
    }

    return 'English'
}

export function createFallbackCommand(text: string): DetectedMentionCommand {
    return {
        intent: detectFallbackIntent(text),
        outputLanguage: detectFallbackLanguage(text),
    }
}

export function parseCommandResponse(
    text: string,
    content: string,
): DetectedMentionCommand {
    const jsonContent = extractJsonObject(content)
    if (!jsonContent) {
        return createFallbackCommand(text)
    }

    try {
        const parsed = JSON.parse(jsonContent) as MentionCommandParsePayload
        const intent = parseIntent(parsed.intent) ?? detectFallbackIntent(text)
        const outputLanguage = normalizeOutputLanguage(
            typeof parsed.languageCode === 'string'
                ? parsed.languageCode
                : typeof parsed.language === 'string'
                  ? parsed.language
                  : null,
        )

        return {
            intent,
            outputLanguage,
        }
    } catch {
        return createFallbackCommand(text)
    }
}
