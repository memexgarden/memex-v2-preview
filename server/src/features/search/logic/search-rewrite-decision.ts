import { hasSearchQueryTimeFrame } from '@app/common/features/search/utils/query-date-filter'

export const SEARCH_REWRITE_DECISION_VERSION = 'search-rewrite-decision-v5'

export type SearchRewriteDecisionMode = 'always' | 'shadow' | 'selective'

export type SearchRewriteClassification = 'skip' | 'rewrite' | 'uncertain'

export type SearchRewriteDecisionReason =
    | 'exact_url'
    | 'exact_domain'
    | 'quoted_phrase'
    | 'specific_identifier'
    | 'safe_exact'
    | 'retrieval_time_frame'
    | 'memory_or_deictic'
    | 'explicit_relationship'
    | 'referential_language'
    | 'annotation_or_highlight'
    | 'negation'
    | 'semantic_anchor_signal'
    | 'content_format'
    | 'broad_natural_language'
    | 'unknown'

export type SearchRewriteClassificationResult = {
    classification: SearchRewriteClassification
    reason: SearchRewriteDecisionReason
}

export type ResolvedSearchRewriteDecision =
    SearchRewriteClassificationResult & {
        mode: SearchRewriteDecisionMode
        version: typeof SEARCH_REWRITE_DECISION_VERSION
        effectiveAction: 'rewrite' | 'skip'
        explicitOverride?: boolean
        cacheHitPreventedSkip?: boolean
        retrievalFirst?: boolean
    }

const EXACT_URL_PATTERN = /^https?:\/\/[^\s]+$/i
const EXACT_DOMAIN_PATTERN =
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}(?:\/[^\s]*)?$/i
const QUOTED_PHRASE_PATTERN = /^(?:".{3,}"|“.{3,}”)$/u
const SPECIFIC_IDENTIFIER_PATTERN =
    /\b(?=[a-z0-9._+-]*[a-z])(?=[a-z0-9._+-]*\d)[a-z0-9]+(?:[._+-][a-z0-9]+)*\b/i
const MEMORY_OR_DEICTIC_PATTERN =
    /\b(?:i\s+(?:saved|bookmarked|highlighted|annotated|saw|read|watched)|my\s+(?:saved|bookmarked|note|notes|highlight|highlights)|remember|remind\s+me|that\s+(?:post|thing|one|item|video|article|tweet)|the\s+(?:post|thing|one|item)\s+(?:i|that|where))\b/i
const EXPLICIT_RELATIONSHIP_PATTERN =
    /\b(?:between\s+.+\s+and|compare|comparison|difference|versus|vs\.?|effect\s+of|impact\s+of|influence\s+of|affects?|causes?|leads?\s+to|connects?\s+to|links?\s+(?:to|with))\b/i
const REFERENTIAL_LANGUAGE_PATTERN =
    /\b(?:it|its|they|them|their|this|that|those|these|he|him|his|she|her|which|where)\b/i
const ANNOTATION_OR_HIGHLIGHT_PATTERN =
    /\b(?:annotation|annotations|annotated|highlight|highlights|highlighted|note|notes)\b/i
const NEGATION_PATTERN = /\b(?:not|without|exclude|excluding|except|never)\b/i
const SEMANTIC_ANCHOR_SIGNAL_PATTERN =
    /\b(?:and|while|with|using|from\s+.+\s+to)\b/i
const CONTENT_FORMAT_PATTERN =
    /\b(?:tweets?|twitter|x\s+posts?|youtube|tiktoks?|reddit|videos?|posts?|websites?|webpages?)\b/i
const NATURAL_LANGUAGE_LEAD_PATTERN =
    /^(?:what|when|where|which|who|why|how|find|show|give|tell|can|could|did|do|does|is|are|was|were)\b/i
const RETRIEVAL_FIRST_BROAD_CONTENT_TYPES = new Set([
    'annotation',
    'image',
    'reddit',
])

const countTerms = (query: string): number =>
    query.trim().split(/\s+/).filter(Boolean).length

const countNormalizedTerms = (query: string): number =>
    query.normalize('NFKC').match(/[\p{L}\p{N}]+/gu)?.length ?? 0

export const classifySearchRewrite = (
    query: string,
): SearchRewriteClassificationResult => {
    const normalizedQuery = query.normalize('NFKC').trim()

    if (
        !EXACT_URL_PATTERN.test(normalizedQuery) &&
        !EXACT_DOMAIN_PATTERN.test(normalizedQuery) &&
        hasSearchQueryTimeFrame(normalizedQuery)
    ) {
        return { classification: 'rewrite', reason: 'retrieval_time_frame' }
    }

    if (MEMORY_OR_DEICTIC_PATTERN.test(normalizedQuery)) {
        return { classification: 'rewrite', reason: 'memory_or_deictic' }
    }
    if (EXPLICIT_RELATIONSHIP_PATTERN.test(normalizedQuery)) {
        return { classification: 'rewrite', reason: 'explicit_relationship' }
    }
    if (ANNOTATION_OR_HIGHLIGHT_PATTERN.test(normalizedQuery)) {
        return { classification: 'rewrite', reason: 'annotation_or_highlight' }
    }
    if (NEGATION_PATTERN.test(normalizedQuery)) {
        return { classification: 'rewrite', reason: 'negation' }
    }
    if (REFERENTIAL_LANGUAGE_PATTERN.test(normalizedQuery)) {
        return { classification: 'rewrite', reason: 'referential_language' }
    }
    if (SEMANTIC_ANCHOR_SIGNAL_PATTERN.test(normalizedQuery)) {
        return { classification: 'rewrite', reason: 'semantic_anchor_signal' }
    }
    if (CONTENT_FORMAT_PATTERN.test(normalizedQuery)) {
        return { classification: 'rewrite', reason: 'content_format' }
    }
    if (
        NATURAL_LANGUAGE_LEAD_PATTERN.test(normalizedQuery) ||
        countTerms(normalizedQuery) >= 6
    ) {
        return { classification: 'rewrite', reason: 'broad_natural_language' }
    }

    if (EXACT_URL_PATTERN.test(normalizedQuery)) {
        return { classification: 'skip', reason: 'exact_url' }
    }
    if (EXACT_DOMAIN_PATTERN.test(normalizedQuery)) {
        return { classification: 'skip', reason: 'exact_domain' }
    }
    if (QUOTED_PHRASE_PATTERN.test(normalizedQuery)) {
        return { classification: 'skip', reason: 'quoted_phrase' }
    }
    if (
        countTerms(normalizedQuery) <= 3 &&
        SPECIFIC_IDENTIFIER_PATTERN.test(normalizedQuery)
    ) {
        return { classification: 'skip', reason: 'specific_identifier' }
    }
    const normalizedTermCount = countNormalizedTerms(normalizedQuery)
    if (normalizedTermCount >= 1 && normalizedTermCount <= 3) {
        return { classification: 'skip', reason: 'safe_exact' }
    }

    return { classification: 'uncertain', reason: 'unknown' }
}

export const parseSearchRewriteDecisionMode = (
    value: string | undefined,
): SearchRewriteDecisionMode => {
    const normalizedValue = value?.trim().toLowerCase()
    return normalizedValue === 'always' || normalizedValue === 'shadow'
        ? normalizedValue
        : 'selective'
}

export const resolveSearchRewriteDecision = (params: {
    query: string
    mode: SearchRewriteDecisionMode
    explicitRewrite?: boolean
    legacyShouldRewrite: boolean
    contentTypes?: string[]
}): ResolvedSearchRewriteDecision => {
    const initialClassification = classifySearchRewrite(params.query)
    const classification =
        params.explicitRewrite == null &&
        params.mode === 'selective' &&
        (params.contentTypes?.length ?? 0) > 0 &&
        params.contentTypes?.every((contentType) =>
            RETRIEVAL_FIRST_BROAD_CONTENT_TYPES.has(contentType),
        ) === true &&
        initialClassification.reason === 'broad_natural_language'
            ? ({
                  classification: 'uncertain',
                  reason: initialClassification.reason,
              } as const)
            : initialClassification
    let effectiveAction: ResolvedSearchRewriteDecision['effectiveAction']

    if (params.explicitRewrite != null) {
        effectiveAction = params.explicitRewrite ? 'rewrite' : 'skip'
    } else if (params.mode === 'always') {
        effectiveAction = 'rewrite'
    } else if (params.mode === 'selective') {
        effectiveAction =
            classification.classification === 'skip' ? 'skip' : 'rewrite'
    } else {
        effectiveAction = params.legacyShouldRewrite ? 'rewrite' : 'skip'
    }

    return {
        ...classification,
        mode: params.mode,
        version: SEARCH_REWRITE_DECISION_VERSION,
        effectiveAction,
        ...(params.explicitRewrite != null
            ? { explicitOverride: params.explicitRewrite }
            : {}),
    }
}
