import type { OpenRouterMessage } from '../types'

export const STORED_REFERENCE_TOKEN_REGEX = /\{\{content:([^}]+)\}\}/g
const STORED_REFERENCE_TOKEN_QUOTED_REGEX =
    /refId:\s*"?\{\{content:([^}]+)\}\}"?/g
const PROMPT_REFERENCE_DASH_PATTERN =
    '[-\u2010\u2011\u2012\u2013\u2014\u2015\u2212]'
export const PROMPT_REFERENCE_TOKEN_REGEX = new RegExp(
    `\\{\\{ref${PROMPT_REFERENCE_DASH_PATTERN}(\\d+)\\}\\}|\\[\\[ref${PROMPT_REFERENCE_DASH_PATTERN}(\\d+)\\]\\]`,
    'g',
)
export const PROMPT_OR_STORED_REFERENCE_TOKEN_REGEX = new RegExp(
    `${PROMPT_REFERENCE_TOKEN_REGEX.source}|\\{\\{content:([^}]+)\\}\\}`,
    'g',
)
const PROMPT_REFERENCE_ID_LINE_REGEX = /refId:\s*(\d+)/g
const STORED_REFERENCE_LIST_ITEM_REGEX =
    /^([ \t]*-[ \t]*)"?\{\{content:([^}]+)\}\}"?/gm
const PROMPT_REFERENCE_LIST_ITEM_REGEX = new RegExp(
    `^([ \\t]*-[ \\t]*)\\{\\{ref${PROMPT_REFERENCE_DASH_PATTERN}(\\d+)\\}\\}`,
    'gm',
)

export function getPromptReferenceMatchNumber(
    match: RegExpExecArray | RegExpMatchArray,
): number | undefined {
    const counter = Number(match[1] ?? match[2])
    return Number.isFinite(counter) ? counter : undefined
}

export function createStoredReferenceToken(contentId: string): string {
    return `{{content:${contentId}}}`
}

export function extractStoredReferenceIds(text: string): string[] {
    const ids: string[] = []

    for (const match of text.matchAll(STORED_REFERENCE_TOKEN_REGEX)) {
        if (match[1]?.trim()) {
            ids.push(match[1].trim())
        }
    }

    return ids
}

export function extractStoredReferenceIdsFromOpenRouterContent(
    content: OpenRouterMessage['content'] | undefined,
): string[] {
    if (typeof content === 'string') {
        return extractStoredReferenceIds(content)
    }

    if (!Array.isArray(content)) {
        return []
    }

    const ids: string[] = []
    for (const part of content) {
        if (part?.type === 'text' && typeof part.text === 'string') {
            ids.push(...extractStoredReferenceIds(part.text))
        }
    }

    return ids
}

export function extractPromptReferenceNumbers(text: string): number[] {
    const counters: number[] = []

    for (const match of text.matchAll(PROMPT_REFERENCE_TOKEN_REGEX)) {
        const counter = getPromptReferenceMatchNumber(match)
        if (counter != null) {
            counters.push(counter)
        }
    }

    for (const match of text.matchAll(PROMPT_REFERENCE_ID_LINE_REGEX)) {
        const counter = Number(match[1])
        if (Number.isFinite(counter)) {
            counters.push(counter)
        }
    }

    for (const match of text.matchAll(PROMPT_REFERENCE_LIST_ITEM_REGEX)) {
        const counter = Number(match[2])
        if (Number.isFinite(counter)) {
            counters.push(counter)
        }
    }

    return counters
}

export function replacePromptReferencesWithStoredTokens(
    text: string,
    params: {
        getContentIdForRefNumber: (refNumber: number) => string | undefined
    },
): string {
    const replaceWithStoredToken = (rawCounter: string): string => {
        const counter = Number(rawCounter)
        if (!Number.isFinite(counter)) {
            return rawCounter
        }

        const contentId = params.getContentIdForRefNumber(counter)
        return contentId ? createStoredReferenceToken(contentId) : rawCounter
    }

    return text
        .replace(
            PROMPT_REFERENCE_LIST_ITEM_REGEX,
            (match, listPrefix, rawCounter) => {
                const replacement = replaceWithStoredToken(rawCounter)
                return replacement === rawCounter
                    ? match
                    : `${listPrefix}"${replacement}"`
            },
        )
        .replace(PROMPT_REFERENCE_ID_LINE_REGEX, (match, rawCounter) => {
            const replacement = replaceWithStoredToken(rawCounter)
            return replacement === rawCounter
                ? match
                : `refId: "${replacement}"`
        })
        .replace(
            PROMPT_REFERENCE_TOKEN_REGEX,
            (match, rawBraceCounter, rawBracketCounter) => {
                const rawCounter = rawBraceCounter ?? rawBracketCounter
                const replacement = replaceWithStoredToken(rawCounter)
                return replacement === rawCounter ? match : replacement
            },
        )
}

export function replaceStoredTokensWithPromptReferences(
    text: string,
    params: {
        getOrAssignRefNumber: (contentId: string) => number
    },
): string {
    return text
        .replace(
            STORED_REFERENCE_LIST_ITEM_REGEX,
            (_match, listPrefix, rawContentId) => {
                const contentId = rawContentId.trim()
                return `${listPrefix}{{ref-${params.getOrAssignRefNumber(contentId)}}}`
            },
        )
        .replace(
            STORED_REFERENCE_TOKEN_QUOTED_REGEX,
            (_match, rawContentId) => {
                const contentId = rawContentId.trim()
                return `refId: ${params.getOrAssignRefNumber(contentId)}`
            },
        )
        .replace(STORED_REFERENCE_TOKEN_REGEX, (_match, rawContentId) => {
            const contentId = rawContentId.trim()
            return `{{ref-${params.getOrAssignRefNumber(contentId)}}}`
        })
}

export function stripAnyStoredOrPromptReferenceMarkers(value: string): string {
    return value
        .replace(STORED_REFERENCE_TOKEN_REGEX, ' ')
        .replace(PROMPT_REFERENCE_TOKEN_REGEX, ' ')
        .replace(/\[\[\d+\]\]\([^)]+\)/g, ' ')
        .replace(/(^|\s)\[\d+\](?=\s|$)/g, '$1 ')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .replace(/[ \t]{2,}/g, ' ')
        .trim()
}

export function invertReferenceMap(
    referenceMap: Record<string, number> | undefined,
): Record<number, string> {
    const inverted: Record<number, string> = {}

    for (const [contentId, refNumber] of Object.entries(referenceMap ?? {})) {
        if (Number.isFinite(refNumber)) {
            inverted[refNumber] = contentId
        }
    }

    return inverted
}

export function migrateLegacyPromptTextToStoredTokens(params: {
    text: string
    referenceMapByNumber: Record<number, string>
}): {
    text: string
    hadLegacyPromptRefs: boolean
    hadStoredTokens: boolean
    unresolvedRefNumbers: number[]
} {
    const promptRefNumbers = extractPromptReferenceNumbers(params.text)
    const unresolvedRefNumbers = [...new Set(promptRefNumbers)].filter(
        (refNumber) => params.referenceMapByNumber[refNumber] == null,
    )

    if (unresolvedRefNumbers.length > 0) {
        return {
            text: params.text,
            hadLegacyPromptRefs: promptRefNumbers.length > 0,
            hadStoredTokens: extractStoredReferenceIds(params.text).length > 0,
            unresolvedRefNumbers,
        }
    }

    return {
        text: replacePromptReferencesWithStoredTokens(params.text, {
            getContentIdForRefNumber: (refNumber) =>
                params.referenceMapByNumber[refNumber],
        }),
        hadLegacyPromptRefs: promptRefNumbers.length > 0,
        hadStoredTokens: extractStoredReferenceIds(params.text).length > 0,
        unresolvedRefNumbers: [],
    }
}
