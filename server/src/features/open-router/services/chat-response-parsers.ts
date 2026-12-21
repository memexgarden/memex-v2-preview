import type {
    SearchAnchorGroup,
    SearchIntentConfidence,
    SearchPhraseGroup,
} from '@app/common/features/search/types'
import { parseSearchDateFilter } from '@app/common/features/search/utils/query-date-filter'
import { normalizeNamedEntityQueryMentions } from '@app/common/features/named-entities/query'
import type { ChatSearchNeedDecision, SearchRewriteResult } from '../types'

const CHAT_SEARCH_PLANNER_MAX_QUERIES = 4

export class InvalidSearchRewriteResponseError extends Error {
    constructor(message: string) {
        super(message)
        this.name = 'InvalidSearchRewriteResponseError'
    }
}

type SearchRewritePayload = {
    embeddingQuery?: unknown
    dateFilter?: unknown
    wordingUncertain?: unknown
    includeAllMatchingContent?: unknown
    requiredTerms?: unknown
    requiredPhrases?: unknown
    optionalTerms?: unknown
    excludedTerms?: unknown
    intentConfidence?: unknown
    anchorGroups?: unknown
    phraseGroups?: unknown
    namedEntityMentions?: unknown
}

type ChatSearchPlannerPayload = {
    queries?: unknown
}

type ChatSearchNeedPayload = {
    action?: unknown
    rationale?: unknown
}

function createFallbackChatSearchQueries(query: string): string[] {
    const normalizedQuery = query.trim()
    return normalizedQuery.length > 0 ? [normalizedQuery] : []
}

function createFallbackChatSearchNeedDecision(input: {
    existingReferenceCount: number
}): ChatSearchNeedDecision {
    return {
        action: input.existingReferenceCount > 0 ? 'reuse-existing' : 'search',
    }
}

function extractJsonObject(content: string): string | null {
    const start = content.indexOf('{')
    const end = content.lastIndexOf('}')

    if (start === -1 || end === -1 || end <= start) {
        return null
    }

    return content.slice(start, end + 1)
}

function normalizeStructuredTerms(value: unknown): string[] {
    if (!Array.isArray(value)) {
        return []
    }

    return Array.from(
        new Set(
            value
                .filter((entry): entry is string => typeof entry === 'string')
                .map((entry) => entry.trim())
                .filter((entry) => entry.length > 0),
        ),
    )
}

function normalizeIntentConfidence(
    value: unknown,
): SearchIntentConfidence | undefined {
    if (value === 'high' || value === 'medium' || value === 'low') {
        return value
    }

    return undefined
}

function normalizeAnchorWeight(value: unknown): number | undefined {
    const parsed =
        typeof value === 'number'
            ? value
            : typeof value === 'string'
              ? Number(value)
              : Number.NaN

    if (!Number.isFinite(parsed) || parsed <= 0) {
        return undefined
    }

    return Math.min(parsed, 1)
}

function normalizeAnchorGroups(value: unknown): SearchAnchorGroup[] {
    if (!Array.isArray(value)) {
        return []
    }

    const normalizedGroups: SearchAnchorGroup[] = []
    const seenKeys = new Set<string>()

    for (const entry of value) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
            continue
        }

        const key =
            typeof (entry as { key?: unknown }).key === 'string'
                ? (entry as { key: string }).key.trim()
                : ''
        const exactTerms = normalizeStructuredTerms(
            (entry as { exactTerms?: unknown }).exactTerms,
        )
        const weight = normalizeAnchorWeight(
            (entry as { weight?: unknown }).weight,
        )

        if (
            !key ||
            exactTerms.length === 0 ||
            weight == null ||
            seenKeys.has(key)
        ) {
            continue
        }

        normalizedGroups.push({
            key,
            exactTerms,
            weight,
        })
        seenKeys.add(key)
    }

    return normalizedGroups
}

function normalizePhraseGroups(value: unknown): SearchPhraseGroup[] {
    if (!Array.isArray(value)) {
        return []
    }

    const normalizedGroups: SearchPhraseGroup[] = []
    const seenPhrases = new Set<string>()

    for (const entry of value) {
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
            continue
        }

        const phrase =
            typeof (entry as { phrase?: unknown }).phrase === 'string'
                ? (entry as { phrase: string }).phrase.trim()
                : ''
        const weight = normalizeAnchorWeight(
            (entry as { weight?: unknown }).weight,
        )

        if (!phrase || weight == null || seenPhrases.has(phrase)) {
            continue
        }

        normalizedGroups.push({
            phrase,
            weight,
        })
        seenPhrases.add(phrase)
    }

    return normalizedGroups
}

/**
 * Bump when parser fallback, normalization, or output semantics change.
 */
export function parseSearchRewriteResponse(
    query: string,
    content: string,
): SearchRewriteResult {
    const jsonContent = extractJsonObject(content)
    if (!jsonContent) {
        throw new InvalidSearchRewriteResponseError(
            'Search rewrite provider returned no JSON object',
        )
    }

    try {
        const parsed = JSON.parse(jsonContent) as SearchRewritePayload
        const requiredTerms = normalizeStructuredTerms(parsed.requiredTerms)
        const requiredPhrases = normalizeStructuredTerms(parsed.requiredPhrases)
        const optionalTerms = normalizeStructuredTerms(parsed.optionalTerms)
        const excludedTerms = normalizeStructuredTerms(parsed.excludedTerms)
        const intentConfidence = normalizeIntentConfidence(
            parsed.intentConfidence,
        )
        const anchorGroups = normalizeAnchorGroups(parsed.anchorGroups)
        const phraseGroups = normalizePhraseGroups(parsed.phraseGroups)
        const namedEntityMentions = normalizeNamedEntityQueryMentions(
            parsed.namedEntityMentions,
        )
        const embeddingQuery =
            typeof parsed.embeddingQuery === 'string' &&
            parsed.embeddingQuery.trim().length > 0
                ? parsed.embeddingQuery.trim()
                : query.trim()

        return {
            embeddingQuery,
            ...(parsed.wordingUncertain === true
                ? { wordingUncertain: true }
                : {}),
            ...(parsed.dateFilter != null
                ? { dateFilter: parseSearchDateFilter(parsed.dateFilter) }
                : {}),
            detectedContentTypes: [],
            ...(parsed.includeAllMatchingContent === true
                ? { includeAllMatchingContent: true }
                : {}),
            ...(requiredTerms.length > 0 ? { requiredTerms } : {}),
            ...(requiredPhrases.length > 0 ? { requiredPhrases } : {}),
            ...(optionalTerms.length > 0 ? { optionalTerms } : {}),
            ...(excludedTerms.length > 0 ? { excludedTerms } : {}),
            ...(intentConfidence ? { intentConfidence } : {}),
            ...(anchorGroups.length > 0 ? { anchorGroups } : {}),
            ...(phraseGroups.length > 0 ? { phraseGroups } : {}),
            namedEntityMentions,
        }
    } catch (error) {
        if (error instanceof InvalidSearchRewriteResponseError) {
            throw error
        }

        throw new InvalidSearchRewriteResponseError(
            'Search rewrite provider returned malformed JSON',
        )
    }
}

function normalizeChatSearchQueries(value: unknown): string[] {
    if (!Array.isArray(value)) {
        return []
    }

    return Array.from(
        new Set(
            value
                .filter((entry): entry is string => typeof entry === 'string')
                .map((entry) => entry.trim())
                .filter((entry) => entry.length > 0),
        ),
    ).slice(0, CHAT_SEARCH_PLANNER_MAX_QUERIES)
}

export function parseChatSearchPlannerResponse(
    query: string,
    content: string,
): string[] {
    const jsonContent = extractJsonObject(content)
    if (!jsonContent) {
        return createFallbackChatSearchQueries(query)
    }

    try {
        const parsed = JSON.parse(jsonContent) as ChatSearchPlannerPayload
        const queries = normalizeChatSearchQueries(parsed.queries)
        return queries.length > 0
            ? queries
            : createFallbackChatSearchQueries(query)
    } catch {
        return createFallbackChatSearchQueries(query)
    }
}

export function parseChatSearchNeedResponse(
    input: {
        existingReferenceCount: number
    },
    content: string,
): ChatSearchNeedDecision {
    const jsonContent = extractJsonObject(content)
    if (!jsonContent) {
        return createFallbackChatSearchNeedDecision(input)
    }

    try {
        const parsed = JSON.parse(jsonContent) as ChatSearchNeedPayload
        const action =
            parsed.action === 'reuse-existing' || parsed.action === 'search'
                ? parsed.action
                : null
        if (!action) {
            return createFallbackChatSearchNeedDecision(input)
        }

        return {
            action,
            ...(typeof parsed.rationale === 'string' &&
            parsed.rationale.trim().length > 0
                ? { rationale: parsed.rationale.trim() }
                : {}),
        }
    } catch {
        return createFallbackChatSearchNeedDecision(input)
    }
}
