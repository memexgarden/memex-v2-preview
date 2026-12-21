import {
    DEFAULT_SEARCH_LIMIT,
    MEMORY_SEARCH_LIMIT,
} from '@app/common/features/search/logic/constants'

import type { SearchQueryTextMatchMode } from '../types'

export type { SearchQueryTextMatchMode } from '../types'
export type SearchIntentConfidence = 'high' | 'medium' | 'low'
export const MIN_SEARCH_RERANK_TERM_COUNT = 4

export type SearchRewriteClassification = 'skip' | 'rewrite' | 'uncertain'
export const SEARCH_PRE_PAGINATION_COVERAGE_MODE = 'canonical_chunks_v1'
export const SEARCH_PRE_PAGINATION_COVERAGE_MIN_TERMS = 5
export const EXPERIMENTAL_COVERAGE_RANKING_SETTING_KEY =
    'memex:experimental-coverage-ranking'

export type SearchPrePaginationCoverageConfig = {
    internalCoverageMode: typeof SEARCH_PRE_PAGINATION_COVERAGE_MODE
    internalCoverageTerms: string[]
}

export interface SearchAnchorGroup {
    key: string
    exactTerms: string[]
    weight: number
}

export interface SearchPhraseGroup {
    phrase: string
    weight: number
}

export interface SearchAnchorEmbedding {
    key: string
    kind: 'anchor' | 'phrase'
    text: string
    weight: number
    embedding: number[]
}

export interface StructuredSearchIntent {
    wordingUncertain?: boolean
    requiredTerms?: string[]
    requiredPhrases?: string[]
    optionalTerms?: string[]
    excludedTerms?: string[]
    intentConfidence?: SearchIntentConfidence
    anchorGroups?: SearchAnchorGroup[]
    phraseGroups?: SearchPhraseGroup[]
}

export interface StrictSearchQueryTextResult {
    queryText?: string
    queryTextMatchMode: SearchQueryTextMatchMode
    strictIntentApplied: boolean
}

export interface HeuristicSearchIntentResult extends StructuredSearchIntent {
    embeddingQuery: string
}

/**
 * Bump when deterministic search intent cleanup changes ranking semantics.
 */
export const SEARCH_INTENT_HEURISTICS_VERSION = 'search-intent-heuristics-v12'

const CONVERSATIONAL_SEARCH_PATTERNS = [
    /\bshow me\b/i,
    /\bfind me\b/i,
    /\blooking for\b/i,
    /\blook for\b/i,
    /\bi saved\b/i,
    /\bi bookmarked\b/i,
    /\bbookmarked\b/i,
    /\bive seen\b/i,
    /\bi've seen\b/i,
    /\bi saw\b/i,
    /\bthe one\b/i,
    /^\s*(that|this|these|those)\b/i,
]

const SEARCH_STOPWORDS = new Set([
    'a',
    'an',
    'and',
    'about',
    'bookmarked',
    'but',
    'for',
    'find',
    'i',
    "i've",
    'ive',
    'from',
    'in',
    'look',
    'looking',
    'me',
    'my',
    'not',
    'of',
    'on',
    'or',
    'saved',
    'saw',
    'seen',
    'show',
    'the',
    'that',
    'these',
    'this',
    'those',
    'to',
    'use',
    'using',
    've',
    'with',
])

const MEMORY_QUERY_PATTERNS = [
    /\bi\s+(saved|bookmarked|saw|read|watched|remember)\b/i,
    /\bmy\s+(annotation\s+)?note\b/i,
    /\bmy\s+(saved\s+)?highlight\b/i,
    /\b(saved\s+)?note\s+(attached|about|comparing|from|where|with)\b/i,
    /\b(saved\s+)?highlight\s+(attached|about|comparing|from|where|with)\b/i,
    /\bthe\s+note\s+(attached|about|comparing|from|where|with)\b/i,
    /\bthe\s+highlight\s+(attached|about|comparing|from|where|with)\b/i,
    /\bthe\s+(post|thing|one|item)\s+(about|where|that|with)\b/i,
    /\bthat\s+(post|thing|one|item)\b/i,
    /\b(which\s+)?(saved|bookmarked)\s+(post|thing|item|thread)\b/i,
    /\bthe\s+.+\b(trick|take|thread)\b/i,
]

export function isMemoryStyleSearchQuery(query?: string): boolean {
    if (!query?.trim()) {
        return false
    }

    return MEMORY_QUERY_PATTERNS.some((pattern) => pattern.test(query))
}

export function getSearchResultPageSize(query?: string): number {
    return isMemoryStyleSearchQuery(query)
        ? MEMORY_SEARCH_LIMIT
        : DEFAULT_SEARCH_LIMIT
}

export function isSearchStopword(term: string): boolean {
    return SEARCH_STOPWORDS.has(term.toLowerCase())
}

const GENERIC_OPTIONAL_SEARCH_TERMS = new Set([
    'app',
    'apps',
    'application',
    'applications',
    'ask',
    'asked',
    'asking',
    'article',
    'articles',
    'content',
    'contents',
    'discuss',
    'discussed',
    'discussing',
    'discussion',
    'discussions',
    'doc',
    'docs',
    'document',
    'documents',
    'item',
    'items',
    'note',
    'notes',
    'page',
    'pages',
    'people',
    'post',
    'posts',
    'site',
    'sites',
    'stuff',
    'talk',
    'talked',
    'talking',
    'talks',
    'thing',
    'things',
    'trick',
    'tricks',
    'tweet',
    'tweets',
    'update',
    'updates',
    'video',
    'videos',
    'website',
    'websites',
])

const MODIFIER_SEARCH_PHRASE_TERMS = new Set([
    'cheaper',
    'compress',
    'compressed',
    'compressing',
    'compression',
    'cost',
    'costs',
    'faster',
    'less',
    'lower',
    'reduced',
    'reduces',
    'reducing',
    'reduction',
    'speedup',
])

const EXPLICIT_MODIFIER_SEARCH_TERMS = new Set([
    'cheaper',
    'compression',
    'faster',
    'less',
    'lower',
])

const DEFAULT_SEARCH_ANCHOR_WEIGHT = 1
const SECONDARY_SEARCH_ANCHOR_WEIGHT = 0.35
const GENERIC_OPTIONAL_SEARCH_ANCHOR_WEIGHT = 0.1
const MAX_SECONDARY_SEARCH_ANCHOR_WEIGHT = 0.55
const NON_OVERLAPPING_HEURISTIC_PHRASE_WEIGHT = 0.1
const MIN_MODIFIER_SEARCH_PHRASE_WEIGHT = 0.7
const MAX_SEARCH_SIGNAL_GROUPS = 10
const STRICT_SEARCH_LEXICAL_STRONG_ANCHOR_RATIO = 0.7
const SEARCH_ANCHOR_WEIGHT_EPSILON = 0.000001

const TITLE_LIGHT_STOP_WORDS = new Set([
    'about',
    'after',
    'again',
    'also',
    'and',
    'are',
    'but',
    'can',
    'did',
    'does',
    'for',
    'from',
    'had',
    'has',
    'have',
    'how',
    'into',
    'not',
    'that',
    'the',
    'this',
    'was',
    'what',
    'when',
    'where',
    'which',
    'who',
    'why',
    'with',
    'you',
])
const TITLE_LIGHT_GENERIC_TERMS = new Set([
    'discuss',
    'discussing',
    'discussion',
    'discussions',
    'people',
    'post',
    'posted',
    'posts',
    'talk',
    'talked',
    'talking',
    'talks',
    'thing',
    'things',
    'tweet',
    'tweets',
    'video',
    'videos',
])

export function preprocessSearchQuery(query: string): string {
    return query
        .replace(/[^\p{L}\p{M}\p{N}\s"']/gu, ' ')
        .trim()
        .split(/\s+/)
        .filter((term) => term.length > 0)
        .join(' ')
}

export function normalizeTitleLightText(value: string): string {
    return value
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
}

export function getTitleLightQueryTerms(query?: string): string[] {
    const normalizedQuery = normalizeTitleLightText(query ?? '')
    const seenTerms = new Set<string>()

    for (const term of normalizedQuery.match(/[a-z0-9]+/g) ?? []) {
        if (
            term.length < 3 ||
            TITLE_LIGHT_STOP_WORDS.has(term) ||
            TITLE_LIGHT_GENERIC_TERMS.has(term)
        ) {
            continue
        }
        seenTerms.add(term)
    }

    return [...seenTerms]
}

export function normalizeLexicalCoverageToken(value: string): string {
    const normalized = normalizeTitleLightText(value)

    if (
        normalized.length > 3 &&
        normalized.endsWith('s') &&
        !/(?:ss|us|is)$/.test(normalized)
    ) {
        return normalized.slice(0, -1)
    }
    return normalized
}

export function getLexicalCoverageTerms(query?: string): string[] {
    return [
        ...new Set(
            getTitleLightQueryTerms(query).map(normalizeLexicalCoverageToken),
        ),
    ]
}

export function getSearchPrePaginationCoverageConfig(params: {
    query?: string
    matchMode: SearchQueryTextMatchMode
    sortBy?: string
    rewriteClassification?: SearchRewriteClassification
    anchorGroups?: SearchAnchorGroup[]
    peopleSearchTerms?: string[]
}): SearchPrePaginationCoverageConfig | undefined {
    const hasEffectiveAnchorGroups = (params.anchorGroups?.length ?? 0) > 0
    const hasPeopleSearchTerms = (params.peopleSearchTerms?.length ?? 0) > 0

    if (
        params.matchMode !== 'OR' ||
        params.sortBy != null ||
        hasEffectiveAnchorGroups ||
        hasPeopleSearchTerms
    ) {
        return undefined
    }

    const internalCoverageTerms = getLexicalCoverageTerms(params.query)
    if (
        internalCoverageTerms.length < SEARCH_PRE_PAGINATION_COVERAGE_MIN_TERMS
    ) {
        return undefined
    }

    return {
        internalCoverageMode: SEARCH_PRE_PAGINATION_COVERAGE_MODE,
        internalCoverageTerms,
    }
}

function normalizeStructuredIntentValues(values?: string[]): string[] {
    if (!Array.isArray(values)) {
        return []
    }

    const normalized = values
        .map((value) => (typeof value === 'string' ? value.trim() : ''))
        .map((value) => preprocessSearchQuery(value).toLowerCase())
        .filter((value) => value.length > 0)

    return [...new Set(normalized)]
}

function normalizeSearchAnchorWeight(value: unknown): number {
    const parsed =
        typeof value === 'number'
            ? value
            : typeof value === 'string'
              ? Number(value)
              : Number.NaN

    if (!Number.isFinite(parsed) || parsed <= 0) {
        return DEFAULT_SEARCH_ANCHOR_WEIGHT
    }

    return Math.min(parsed, 1)
}

function normalizeAnchorGroups(
    anchorGroups?: SearchAnchorGroup[],
): SearchAnchorGroup[] {
    if (!Array.isArray(anchorGroups)) {
        return []
    }

    const normalizedGroups: SearchAnchorGroup[] = []
    const seenKeys = new Set<string>()

    for (const anchorGroup of anchorGroups) {
        if (!anchorGroup || typeof anchorGroup !== 'object') {
            continue
        }

        const exactTerms = normalizeStructuredIntentValues(
            anchorGroup.exactTerms,
        )
        const keyCandidate = preprocessSearchQuery(anchorGroup.key ?? '')
            .toLowerCase()
            .trim()
        const key = keyCandidate.length > 0 ? keyCandidate : exactTerms[0]

        if (!key || exactTerms.length === 0 || seenKeys.has(key)) {
            continue
        }

        normalizedGroups.push({
            key,
            exactTerms,
            weight: normalizeSearchAnchorWeight(anchorGroup.weight),
        })
        seenKeys.add(key)
    }

    return normalizedGroups
}

function normalizePhraseGroups(
    phraseGroups?: SearchPhraseGroup[],
): SearchPhraseGroup[] {
    if (!Array.isArray(phraseGroups)) {
        return []
    }

    const normalizedGroups: SearchPhraseGroup[] = []
    const seenPhrases = new Set<string>()

    for (const phraseGroup of phraseGroups) {
        if (!phraseGroup || typeof phraseGroup !== 'object') {
            continue
        }

        const phrase = preprocessSearchQuery(phraseGroup.phrase ?? '')
            .toLowerCase()
            .trim()
        if (!phrase || seenPhrases.has(phrase)) {
            continue
        }

        normalizedGroups.push({
            phrase,
            weight: normalizeSearchAnchorWeight(phraseGroup.weight),
        })
        seenPhrases.add(phrase)
    }

    return normalizedGroups
}

function normalizeSearchTokens(text: string): string[] {
    const normalizedText = preprocessSearchQuery(text).toLowerCase()

    if (normalizedText.length === 0) {
        return []
    }

    return normalizedText.split(/\s+/).filter(Boolean)
}

function extractQuotedSearchPhrases(query: string): string[] {
    return tokenizeQuery(query)
        .filter((token) => token.quoted)
        .map((token) => preprocessSearchQuery(token.term).toLowerCase())
        .filter((token) => token.length > 0)
}

function extractHeuristicAnchorPhrases(params: {
    originalQuery: string
}): string[] {
    const phrases = new Set<string>()
    const tokens = tokenizeQuery(params.originalQuery).flatMap((token) =>
        token.quoted
            ? []
            : preprocessSearchQuery(token.term)
                  .toLowerCase()
                  .split(/\s+/)
                  .filter(Boolean),
    )

    for (let index = 0; index < tokens.length - 1; index += 1) {
        const firstToken = tokens[index]
        const secondToken = tokens[index + 1]
        if (
            SEARCH_STOPWORDS.has(firstToken) ||
            SEARCH_STOPWORDS.has(secondToken) ||
            GENERIC_OPTIONAL_SEARCH_TERMS.has(firstToken) ||
            GENERIC_OPTIONAL_SEARCH_TERMS.has(secondToken)
        ) {
            continue
        }

        phrases.add(`${firstToken} ${secondToken}`)
    }

    return [...phrases]
}

export function buildLiteralSearchEvidence(query: string): {
    anchorGroups: SearchAnchorGroup[]
    phraseGroups: SearchPhraseGroup[]
} {
    const tokens = normalizeSearchTokens(query)
    const anchorTokens = tokens.filter(
        (token) =>
            !SEARCH_STOPWORDS.has(token) &&
            !GENERIC_OPTIONAL_SEARCH_TERMS.has(token),
    )
    const uniqueAnchorTokens = [...new Set(anchorTokens)].slice(
        0,
        MAX_SEARCH_SIGNAL_GROUPS,
    )
    const anchorGroups = uniqueAnchorTokens.map((token) => ({
        key: token,
        exactTerms: [token],
        weight: DEFAULT_SEARCH_ANCHOR_WEIGHT,
    }))

    const phraseCandidates = new Set<string>()
    const quotedPhrases = extractQuotedSearchPhrases(query)
    for (const phrase of quotedPhrases) {
        phraseCandidates.add(phrase)
    }

    if (
        tokens.length >= 2 &&
        tokens.length <= MAX_SEARCH_SIGNAL_GROUPS &&
        uniqueAnchorTokens.length >= 2
    ) {
        phraseCandidates.add(tokens.join(' '))
    }

    for (const phrase of extractHeuristicAnchorPhrases({
        originalQuery: query,
    })) {
        phraseCandidates.add(phrase)
    }

    const phraseGroups = [...phraseCandidates]
        .slice(0, MAX_SEARCH_SIGNAL_GROUPS)
        .map((phrase) => ({
            phrase,
            weight: quotedPhrases.includes(phrase)
                ? DEFAULT_SEARCH_ANCHOR_WEIGHT
                : phrase === tokens.join(' ')
                  ? DEFAULT_SEARCH_ANCHOR_WEIGHT
                  : MAX_SECONDARY_SEARCH_ANCHOR_WEIGHT,
        }))

    return {
        anchorGroups,
        phraseGroups,
    }
}

function preserveDroppedModifierPhrasesInEmbeddingQuery(params: {
    embeddingQuery: string
    phraseGroups: SearchPhraseGroup[]
}): string {
    const embeddingQuery = params.embeddingQuery.trim()
    if (embeddingQuery.length === 0 || params.phraseGroups.length === 0) {
        return embeddingQuery
    }

    const embeddingTokens = new Set(normalizeSearchTokens(embeddingQuery))
    const normalizedEmbeddingQuery =
        preprocessSearchQuery(embeddingQuery).toLowerCase()
    const phrasesToPreserve: string[] = []

    for (const phraseGroup of params.phraseGroups) {
        if (phraseGroup.weight < MIN_MODIFIER_SEARCH_PHRASE_WEIGHT) {
            continue
        }

        const phrase = preprocessSearchQuery(phraseGroup.phrase).toLowerCase()
        const phraseTokens = normalizeSearchTokens(phrase)
        const hasModifierTerm = phraseTokens.some((token) =>
            MODIFIER_SEARCH_PHRASE_TERMS.has(token),
        )
        const hasDroppedTerm = phraseTokens.some(
            (token) => !embeddingTokens.has(token),
        )

        if (
            !hasModifierTerm ||
            !hasDroppedTerm ||
            normalizedEmbeddingQuery.includes(phrase)
        ) {
            continue
        }

        phrasesToPreserve.push(phrase)
        for (const token of phraseTokens) {
            embeddingTokens.add(token)
        }
    }

    return phrasesToPreserve.length > 0
        ? `${embeddingQuery} ${phrasesToPreserve.join(' ')}`
        : embeddingQuery
}

function orderSearchTerms(params: {
    terms: string[]
    preferredOrders: string[][]
}): string[] {
    const termSet = new Set(params.terms)
    const orderedTerms: string[] = []
    const seen = new Set<string>()

    for (const preferredOrder of params.preferredOrders) {
        for (const term of preferredOrder) {
            if (termSet.has(term) && !seen.has(term)) {
                orderedTerms.push(term)
                seen.add(term)
            }
        }
    }

    for (const term of params.terms) {
        if (!seen.has(term)) {
            orderedTerms.push(term)
            seen.add(term)
        }
    }

    return orderedTerms
}

function extractExplicitModifierSearchPhrases(query: string): string[] {
    const tokens = normalizeSearchTokens(query)
    const phrases: string[] = []

    for (let index = 0; index < tokens.length; index += 1) {
        const token = tokens[index]
        if (!EXPLICIT_MODIFIER_SEARCH_TERMS.has(token)) {
            continue
        }

        const nextToken = tokens[index + 1]
        const phrase =
            token === 'compression' ||
            !nextToken ||
            SEARCH_STOPWORDS.has(nextToken) ||
            GENERIC_OPTIONAL_SEARCH_TERMS.has(nextToken)
                ? token
                : `${token} ${nextToken}`

        if (!phrases.includes(phrase)) {
            phrases.push(phrase)
        }
    }

    return phrases
}

function preserveExplicitModifierSearchPhrases(params: {
    embeddingQuery: string
    phrases: string[]
    preferredOrder: string[]
}): string {
    const originalEmbeddingTokens = normalizeSearchTokens(params.embeddingQuery)
    const embeddingTokens = new Set(originalEmbeddingTokens)
    let changed = false

    for (const phrase of params.phrases) {
        const phraseTokens = normalizeSearchTokens(phrase)
        if (phraseTokens.every((token) => embeddingTokens.has(token))) {
            continue
        }

        changed = true
        for (const token of phraseTokens) {
            embeddingTokens.add(token)
        }
    }

    if (!changed) {
        return params.embeddingQuery.trim()
    }

    return orderSearchTerms({
        terms: [...embeddingTokens],
        preferredOrders: [params.preferredOrder, originalEmbeddingTokens],
    }).join(' ')
}

function clampSecondarySearchAnchorWeight(weight: number): number {
    return Math.min(
        Math.max(weight, SECONDARY_SEARCH_ANCHOR_WEIGHT),
        MAX_SECONDARY_SEARCH_ANCHOR_WEIGHT,
    )
}

function isGenericOptionalSearchSignal(term: string): boolean {
    const tokens = normalizeSearchTokens(term)
    return (
        tokens.length > 0 &&
        tokens.every((token) => GENERIC_OPTIONAL_SEARCH_TERMS.has(token))
    )
}

function resolveFinalAnchorGroups(params: {
    existingAnchorGroups: SearchAnchorGroup[]
    requiredTerms: string[]
    optionalTerms?: string[]
    optionalTermsToSynthesize?: string[]
}): SearchAnchorGroup[] {
    if (
        params.requiredTerms.length === 0 &&
        params.existingAnchorGroups.length === 0
    ) {
        return []
    }

    const requiredTermSet = new Set(params.requiredTerms)
    const optionalTerms = normalizeStructuredIntentValues(params.optionalTerms)
    const optionalTermSet = new Set(optionalTerms)
    const optionalTermsToSynthesize = normalizeStructuredIntentValues(
        params.optionalTermsToSynthesize ?? params.optionalTerms,
    )
    const coveredTerms = new Set<string>()
    const resolvedGroups: SearchAnchorGroup[] = []
    const seenKeys = new Set<string>()

    for (const anchorGroup of params.existingAnchorGroups) {
        const matchesRequiredTerms = anchorGroup.exactTerms.some((term) =>
            requiredTermSet.has(term),
        )
        const matchesDemotedGenericTerm = anchorGroup.exactTerms.some(
            (term) =>
                optionalTermSet.has(term) &&
                isGenericOptionalSearchSignal(term),
        )
        const exactTerms = orderSearchTerms({
            terms: anchorGroup.exactTerms,
            preferredOrders: [params.requiredTerms, optionalTerms],
        })

        if (exactTerms.length === 0 || seenKeys.has(anchorGroup.key)) {
            continue
        }

        resolvedGroups.push({
            key: anchorGroup.key,
            exactTerms,
            weight: matchesRequiredTerms
                ? anchorGroup.weight
                : matchesDemotedGenericTerm
                  ? SECONDARY_SEARCH_ANCHOR_WEIGHT
                  : clampSecondarySearchAnchorWeight(anchorGroup.weight),
        })
        seenKeys.add(anchorGroup.key)

        for (const exactTerm of exactTerms) {
            coveredTerms.add(exactTerm)
        }
    }

    for (const requiredTerm of params.requiredTerms) {
        if (coveredTerms.has(requiredTerm) || seenKeys.has(requiredTerm)) {
            continue
        }

        resolvedGroups.push({
            key: requiredTerm,
            exactTerms: [requiredTerm],
            weight: DEFAULT_SEARCH_ANCHOR_WEIGHT,
        })
        seenKeys.add(requiredTerm)
        coveredTerms.add(requiredTerm)
    }

    for (const optionalTerm of optionalTermsToSynthesize) {
        if (coveredTerms.has(optionalTerm) || seenKeys.has(optionalTerm)) {
            continue
        }

        resolvedGroups.push({
            key: optionalTerm,
            exactTerms: [optionalTerm],
            weight: isGenericOptionalSearchSignal(optionalTerm)
                ? GENERIC_OPTIONAL_SEARCH_ANCHOR_WEIGHT
                : SECONDARY_SEARCH_ANCHOR_WEIGHT,
        })
        seenKeys.add(optionalTerm)
        coveredTerms.add(optionalTerm)
    }

    const termOrder = new Map(
        params.requiredTerms.map((term, index) => [term, index] as const),
    )
    const optionalOrder = new Map(
        optionalTerms.map((term, index) => [term, index] as const),
    )

    const exactTermOwnerByNormalizedTerm = new Map<
        string,
        { groupIndex: number; key: string; weight: number }
    >()
    for (const [groupIndex, anchorGroup] of resolvedGroups.entries()) {
        for (const exactTerm of anchorGroup.exactTerms) {
            const normalizedExactTerm = preprocessSearchQuery(exactTerm)
                .toLowerCase()
                .trim()
            const currentOwner =
                exactTermOwnerByNormalizedTerm.get(normalizedExactTerm)
            const candidateOwner = {
                groupIndex,
                key: anchorGroup.key,
                weight: anchorGroup.weight,
            }
            const shouldReplaceOwner =
                currentOwner == null ||
                candidateOwner.weight >
                    currentOwner.weight + SEARCH_ANCHOR_WEIGHT_EPSILON ||
                (Math.abs(candidateOwner.weight - currentOwner.weight) <=
                    SEARCH_ANCHOR_WEIGHT_EPSILON &&
                    (candidateOwner.groupIndex < currentOwner.groupIndex ||
                        (candidateOwner.groupIndex ===
                            currentOwner.groupIndex &&
                            candidateOwner.key.localeCompare(currentOwner.key) <
                                0)))

            if (shouldReplaceOwner) {
                exactTermOwnerByNormalizedTerm.set(
                    normalizedExactTerm,
                    candidateOwner,
                )
            }
        }
    }

    const deduplicatedGroups = resolvedGroups.flatMap(
        (anchorGroup, groupIndex) => {
            const exactTerms = anchorGroup.exactTerms.filter((exactTerm) => {
                const normalizedExactTerm = preprocessSearchQuery(exactTerm)
                    .toLowerCase()
                    .trim()
                return (
                    exactTermOwnerByNormalizedTerm.get(normalizedExactTerm)
                        ?.groupIndex === groupIndex
                )
            })

            return exactTerms.length > 0
                ? [
                      {
                          ...anchorGroup,
                          exactTerms,
                      },
                  ]
                : []
        },
    )

    return deduplicatedGroups
        .sort((a, b) => {
            const aIndex = Math.min(
                ...a.exactTerms.map(
                    (term) => termOrder.get(term) ?? Number.MAX_SAFE_INTEGER,
                ),
            )
            const bIndex = Math.min(
                ...b.exactTerms.map(
                    (term) => termOrder.get(term) ?? Number.MAX_SAFE_INTEGER,
                ),
            )

            if (aIndex !== bIndex) {
                return aIndex - bIndex
            }

            const weightDelta = b.weight - a.weight
            if (Math.abs(weightDelta) > SEARCH_ANCHOR_WEIGHT_EPSILON) {
                return weightDelta
            }

            const aOptionalIndex = Math.min(
                ...a.exactTerms.map(
                    (term) =>
                        optionalOrder.get(term) ?? Number.MAX_SAFE_INTEGER,
                ),
            )
            const bOptionalIndex = Math.min(
                ...b.exactTerms.map(
                    (term) =>
                        optionalOrder.get(term) ?? Number.MAX_SAFE_INTEGER,
                ),
            )

            if (aOptionalIndex !== bOptionalIndex) {
                return aOptionalIndex - bOptionalIndex
            }

            return a.key.localeCompare(b.key)
        })
        .slice(0, MAX_SEARCH_SIGNAL_GROUPS)
}

function resolveFinalPhraseGroups(params: {
    existingPhraseGroups: SearchPhraseGroup[]
    requiredPhrases: string[]
    rankingPhrases?: string[]
    rankingPhraseWeights?: Map<string, number>
}): SearchPhraseGroup[] {
    const requestedPhrases = orderSearchTerms({
        terms: [
            ...new Set([
                ...params.requiredPhrases,
                ...(params.rankingPhrases ?? []),
                ...params.existingPhraseGroups.map(
                    (phraseGroup) => phraseGroup.phrase,
                ),
            ]),
        ],
        preferredOrders: [
            params.requiredPhrases,
            params.rankingPhrases ?? [],
            params.existingPhraseGroups.map(
                (phraseGroup) => phraseGroup.phrase,
            ),
        ],
    })

    if (requestedPhrases.length === 0) {
        return []
    }

    const phraseSet = new Set(requestedPhrases)
    const resolvedGroups = params.existingPhraseGroups
        .filter((phraseGroup) => phraseSet.has(phraseGroup.phrase))
        .map((phraseGroup) => ({
            ...phraseGroup,
            weight:
                params.requiredPhrases.includes(phraseGroup.phrase) ||
                (params.rankingPhrases ?? []).includes(phraseGroup.phrase)
                    ? phraseGroup.weight
                    : clampSecondarySearchAnchorWeight(phraseGroup.weight),
        }))
    const coveredPhrases = new Set(
        resolvedGroups.map((phraseGroup) => phraseGroup.phrase),
    )

    for (const requestedPhrase of requestedPhrases) {
        if (coveredPhrases.has(requestedPhrase)) {
            continue
        }

        resolvedGroups.push({
            phrase: requestedPhrase,
            weight:
                params.rankingPhraseWeights?.get(requestedPhrase) ??
                DEFAULT_SEARCH_ANCHOR_WEIGHT,
        })
    }

    const phraseOrder = new Map(
        requestedPhrases.map((phrase, index) => [phrase, index] as const),
    )

    return resolvedGroups
        .sort(
            (a, b) =>
                (phraseOrder.get(a.phrase) ?? Number.MAX_SAFE_INTEGER) -
                (phraseOrder.get(b.phrase) ?? Number.MAX_SAFE_INTEGER),
        )
        .slice(0, MAX_SEARCH_SIGNAL_GROUPS)
}

export function applySearchIntentHeuristics(params: {
    originalQuery: string
    embeddingQuery: string
    intent: StructuredSearchIntent
}): HeuristicSearchIntentResult {
    const excludedTerms = normalizeStructuredIntentValues(
        params.intent.excludedTerms,
    )
    const excludedTermTokens = new Set(
        excludedTerms.flatMap((term) => normalizeSearchTokens(term)),
    )
    const modelOptionalTerms = normalizeStructuredIntentValues(
        params.intent.optionalTerms,
    ).filter(
        (term) =>
            !normalizeSearchTokens(term).some((token) =>
                excludedTermTokens.has(token),
            ),
    )
    const requiredTerms = new Set(
        normalizeStructuredIntentValues(params.intent.requiredTerms).filter(
            (term) =>
                !normalizeSearchTokens(term).some((token) =>
                    excludedTermTokens.has(token),
                ),
        ),
    )
    const modelRequiredPhrases = normalizeStructuredIntentValues(
        params.intent.requiredPhrases,
    )
    const requiredPhrases = new Set(
        normalizeStructuredIntentValues(params.intent.requiredPhrases),
    )
    const optionalTerms = new Set(modelOptionalTerms)
    for (const requiredTerm of requiredTerms) {
        const requiredTermTokens = normalizeSearchTokens(requiredTerm)
        if (
            requiredTermTokens.length > 0 &&
            requiredTermTokens.every((token) =>
                GENERIC_OPTIONAL_SEARCH_TERMS.has(token),
            )
        ) {
            requiredTerms.delete(requiredTerm)
            optionalTerms.add(requiredTerm)
        }
    }
    const existingAnchorGroups = normalizeAnchorGroups(
        params.intent.anchorGroups,
    )
    const existingPhraseGroups = normalizePhraseGroups(
        params.intent.phraseGroups,
    )

    const quotedPhrases = extractQuotedSearchPhrases(params.originalQuery)
    const quotedPhraseSet = new Set(quotedPhrases)
    const heuristicAnchorPhrases = extractHeuristicAnchorPhrases({
        originalQuery: params.originalQuery,
    })
    const explicitModifierPhrases = extractExplicitModifierSearchPhrases(
        params.originalQuery,
    )

    for (const phrase of modelRequiredPhrases) {
        if (!quotedPhraseSet.has(phrase)) {
            requiredPhrases.delete(phrase)
            for (const token of normalizeSearchTokens(phrase)) {
                requiredTerms.add(token)
            }
        }
    }

    const originalTokens = normalizeSearchTokens(params.originalQuery)
    const originalAnchorTokens = originalTokens.filter(
        (token) =>
            !SEARCH_STOPWORDS.has(token) &&
            !GENERIC_OPTIONAL_SEARCH_TERMS.has(token) &&
            !excludedTermTokens.has(token),
    )
    const originalGenericTokens = originalTokens.filter((token) =>
        GENERIC_OPTIONAL_SEARCH_TERMS.has(token),
    )
    const embeddingTokens = normalizeSearchTokens(params.embeddingQuery)
    const anchorTokens = embeddingTokens.filter(
        (token) =>
            !SEARCH_STOPWORDS.has(token) &&
            !GENERIC_OPTIONAL_SEARCH_TERMS.has(token) &&
            !excludedTermTokens.has(token),
    )
    const genericTokens = embeddingTokens.filter((token) =>
        GENERIC_OPTIONAL_SEARCH_TERMS.has(token),
    )
    const shouldUseHeuristicAnchorPhrases =
        requiredTerms.size === 0 &&
        requiredPhrases.size === 0 &&
        (params.intent.intentConfidence === 'medium' ||
            genericTokens.length > 0 ||
            quotedPhrases.length > 0)
    const derivedHeuristicAnchorPhrases = shouldUseHeuristicAnchorPhrases
        ? heuristicAnchorPhrases
        : []

    for (const token of genericTokens) {
        optionalTerms.add(token)
    }

    const shouldPromoteStrictIntent =
        params.intent.intentConfidence === 'high' ||
        quotedPhrases.length > 0 ||
        (params.intent.intentConfidence === 'medium' &&
            (anchorTokens.length > 1 ||
                derivedHeuristicAnchorPhrases.length > 0 ||
                quotedPhrases.length > 0 ||
                (anchorTokens.length === 1 &&
                    originalGenericTokens.length > 0))) ||
        (derivedHeuristicAnchorPhrases.length > 0 &&
            originalAnchorTokens.length >= 3 &&
            anchorTokens.length > 1 &&
            genericTokens.length > 0)

    if (shouldPromoteStrictIntent) {
        for (const phrase of quotedPhrases) {
            requiredPhrases.add(phrase)
        }
        for (const phrase of derivedHeuristicAnchorPhrases) {
            for (const token of normalizeSearchTokens(phrase)) {
                requiredTerms.add(token)
            }
        }

        const phraseCoveredTokens = new Set(
            [...requiredPhrases].flatMap((phrase) =>
                normalizeSearchTokens(phrase),
            ),
        )

        // The semantic rewrite is a sentence, not a list of mandatory
        // anchors. Use the model's topical signals when it supplied them.
        const missingAnchorTokens =
            existingAnchorGroups.length > 0 || requiredTerms.size > 0
                ? []
                : anchorTokens
        for (const token of missingAnchorTokens) {
            if (!phraseCoveredTokens.has(token)) {
                requiredTerms.add(token)
            }
        }
        for (const phrase of explicitModifierPhrases) {
            for (const token of normalizeSearchTokens(phrase)) {
                if (
                    !SEARCH_STOPWORDS.has(token) &&
                    !GENERIC_OPTIONAL_SEARCH_TERMS.has(token)
                ) {
                    requiredTerms.add(token)
                }
            }
        }
    }

    const phraseCoveredTokens = new Set(
        [...requiredPhrases].flatMap((phrase) => normalizeSearchTokens(phrase)),
    )
    for (const token of phraseCoveredTokens) {
        requiredTerms.delete(token)
    }

    const baseEmbeddingQuery = params.embeddingQuery.trim()
    const explicitModifierEmbeddingQuery =
        preserveExplicitModifierSearchPhrases({
            embeddingQuery: baseEmbeddingQuery,
            phrases: explicitModifierPhrases,
            preferredOrder: originalAnchorTokens,
        })
    const resolvedRequiredTerms =
        requiredTerms.size > 0
            ? orderSearchTerms({
                  terms: [...requiredTerms],
                  preferredOrders: [originalAnchorTokens, anchorTokens],
              })
            : []
    const resolvedRequiredPhrases = [...requiredPhrases]
    const rankingPhrases = orderSearchTerms({
        terms: [
            ...new Set([
                ...modelRequiredPhrases,
                ...existingPhraseGroups.map((group) => group.phrase),
                ...resolvedRequiredTerms.filter((term) => term.includes(' ')),
                ...(existingAnchorGroups.length === 0 &&
                existingPhraseGroups.length === 0
                    ? heuristicAnchorPhrases
                    : []),
                ...explicitModifierPhrases,
            ]),
        ],
        preferredOrders: [
            modelRequiredPhrases,
            heuristicAnchorPhrases,
            explicitModifierPhrases,
        ],
    })
    const topicTokens = new Set([...resolvedRequiredTerms, ...anchorTokens])
    const rankingPhraseWeights = new Map<string, number>()
    for (const phrase of heuristicAnchorPhrases) {
        const phraseTokens = normalizeSearchTokens(phrase)
        const overlapsTopic = phraseTokens.some((token) =>
            topicTokens.has(token),
        )

        if (!overlapsTopic) {
            rankingPhraseWeights.set(
                phrase,
                NON_OVERLAPPING_HEURISTIC_PHRASE_WEIGHT,
            )
        }
    }
    for (const phrase of explicitModifierPhrases) {
        rankingPhraseWeights.set(phrase, 1)
    }
    const resolvedPhraseGroups = resolveFinalPhraseGroups({
        existingPhraseGroups,
        requiredPhrases: resolvedRequiredPhrases,
        rankingPhrases,
        rankingPhraseWeights,
    })
    const resolvedAnchorGroups = resolveFinalAnchorGroups({
        existingAnchorGroups,
        requiredTerms: resolvedRequiredTerms,
        optionalTerms: [...optionalTerms],
        optionalTermsToSynthesize: modelOptionalTerms,
    })
    const embeddingQuery = preserveDroppedModifierPhrasesInEmbeddingQuery({
        embeddingQuery: explicitModifierEmbeddingQuery,
        phraseGroups: resolvedPhraseGroups,
    })
    const finalAnchorGroups = resolvedAnchorGroups

    return {
        embeddingQuery,
        ...(resolvedRequiredTerms.length > 0
            ? {
                  requiredTerms: resolvedRequiredTerms,
              }
            : {}),
        ...(resolvedRequiredPhrases.length > 0
            ? { requiredPhrases: resolvedRequiredPhrases }
            : {}),
        ...(optionalTerms.size > 0
            ? { optionalTerms: [...optionalTerms] }
            : {}),
        ...(finalAnchorGroups.length > 0
            ? { anchorGroups: finalAnchorGroups }
            : {}),
        ...(resolvedPhraseGroups.length > 0
            ? { phraseGroups: resolvedPhraseGroups }
            : {}),
        ...(excludedTerms.length > 0 ? { excludedTerms } : {}),
        ...(shouldPromoteStrictIntent
            ? { intentConfidence: 'high' as const }
            : params.intent.intentConfidence
              ? { intentConfidence: params.intent.intentConfidence }
              : {}),
    }
}

function formatWebsearchOperand(value: string): string {
    return /\s/.test(value) ? `"${value}"` : value
}

export function tokenizeQuery(
    query: string,
): { term: string; quoted: boolean }[] {
    const terms: { term: string; quoted: boolean }[] = []
    const regex = /"([^"]*)"|'([^']*)'|(\S+)/g
    let match
    while ((match = regex.exec(query)) !== null) {
        if (match[1] !== undefined && match[1].length > 0) {
            terms.push({ term: match[1], quoted: true })
        } else if (match[2] !== undefined && match[2].length > 0) {
            terms.push({ term: match[2], quoted: true })
        } else if (match[3] !== undefined && match[3].length > 0) {
            const term = match[3].replace(/^["']|["']$/g, '')
            if (term.length > 0) {
                terms.push({ term, quoted: false })
            }
        }
    }
    return terms
}

export function buildSearchQueryText(
    query: string,
    matchMode: SearchQueryTextMatchMode = 'OR',
): string {
    if (matchMode === 'WEBSEARCH') {
        return query.trim()
    }

    if (matchMode === 'AND') {
        return preprocessSearchQuery(query)
    }

    return tokenizeQuery(preprocessSearchQuery(query))
        .map(({ term }) => formatWebsearchOperand(term))
        .join(' OR ')
}

export function shouldUseStrictSearchIntent(
    intent: StructuredSearchIntent,
): boolean {
    if (intent.intentConfidence !== 'high') {
        return false
    }

    const requiredTerms = normalizeStructuredIntentValues(intent.requiredTerms)
    const requiredPhrases = normalizeStructuredIntentValues(
        intent.requiredPhrases,
    )

    return requiredTerms.length > 0 || requiredPhrases.length > 0
}

export function buildStrictSearchQueryText(
    intent: StructuredSearchIntent,
): StrictSearchQueryTextResult {
    if (!shouldUseStrictSearchIntent(intent)) {
        return {
            queryTextMatchMode: 'OR',
            strictIntentApplied: false,
        }
    }

    const requiredTerms = normalizeStructuredIntentValues(intent.requiredTerms)
    const requiredPhrases = normalizeStructuredIntentValues(
        intent.requiredPhrases,
    )
    const anchorGroups = normalizeAnchorGroups(intent.anchorGroups)
    const excludedTerms = normalizeStructuredIntentValues(intent.excludedTerms)
    const strongestAnchorWeight =
        anchorGroups.length > 0
            ? Math.max(...anchorGroups.map((anchorGroup) => anchorGroup.weight))
            : null
    const lexicalRequiredTerms =
        strongestAnchorWeight != null
            ? orderSearchTerms({
                  terms: [
                      ...new Set(
                          anchorGroups
                              .filter(
                                  (anchorGroup) =>
                                      anchorGroup.weight >=
                                      strongestAnchorWeight *
                                          STRICT_SEARCH_LEXICAL_STRONG_ANCHOR_RATIO -
                                          SEARCH_ANCHOR_WEIGHT_EPSILON,
                              )
                              .flatMap((anchorGroup) =>
                                  anchorGroup.exactTerms.filter((term) =>
                                      requiredTerms.includes(term),
                                  ),
                              ),
                      ),
                  ],
                  preferredOrders: [requiredTerms],
              })
            : []
    const requiredParts = [
        ...(lexicalRequiredTerms.length > 0
            ? lexicalRequiredTerms
            : requiredTerms),
        ...requiredPhrases.map((phrase) => `"${phrase}"`),
    ]

    if (requiredParts.length === 0) {
        return {
            queryTextMatchMode: 'OR',
            strictIntentApplied: false,
        }
    }

    if (requiredPhrases.length > 0 || excludedTerms.length > 0) {
        const queryText = [
            ...(lexicalRequiredTerms.length > 0
                ? lexicalRequiredTerms
                : requiredTerms
            ).map(formatWebsearchOperand),
            ...requiredPhrases.map((phrase) => `"${phrase}"`),
            ...excludedTerms.map(
                (excludedTerm) => `-${formatWebsearchOperand(excludedTerm)}`,
            ),
        ]
            .join(' ')
            .trim()

        return {
            queryText: queryText.length > 0 ? queryText : undefined,
            queryTextMatchMode: 'WEBSEARCH',
            strictIntentApplied: queryText.length > 0,
        }
    }

    const queryText = (
        lexicalRequiredTerms.length > 0 ? lexicalRequiredTerms : requiredTerms
    )
        .join(' ')
        .trim()

    return {
        queryText: queryText.length > 0 ? queryText : undefined,
        queryTextMatchMode: 'OR',
        strictIntentApplied: queryText.length > 0,
    }
}

export function buildLexicalCandidateConceptGroups(
    intent: StructuredSearchIntent,
): string[][] | undefined {
    if (!shouldUseStrictSearchIntent(intent)) {
        return undefined
    }

    const hasTopicalToken = (term: string): boolean =>
        normalizeSearchTokens(term).some(
            (token) =>
                !SEARCH_STOPWORDS.has(token) &&
                !GENERIC_OPTIONAL_SEARCH_TERMS.has(token),
        )
    const requiredTerms = normalizeStructuredIntentValues(
        intent.requiredTerms,
    ).filter(hasTopicalToken)
    const requiredTermSet = new Set(requiredTerms)
    const anchorGroups = normalizeAnchorGroups(intent.anchorGroups)
    const strongestAnchorWeight = Math.max(
        0,
        ...anchorGroups.map((group) => group.weight),
    )
    const strongConcepts = anchorGroups
        .filter(
            (group) =>
                group.weight >=
                    strongestAnchorWeight *
                        STRICT_SEARCH_LEXICAL_STRONG_ANCHOR_RATIO -
                        SEARCH_ANCHOR_WEIGHT_EPSILON &&
                group.exactTerms.some((term) => requiredTermSet.has(term)),
        )
        .sort((left, right) => right.weight - left.weight)
        .map((group) => group.exactTerms.filter(hasTopicalToken))
    const concepts =
        strongConcepts.length > 0
            ? strongConcepts
            : requiredTerms.map((term) => [term])
    const seenConcepts = new Set<string>()
    const uniqueConcepts = concepts.filter((terms) => {
        const key = JSON.stringify([...terms].sort())
        if (terms.length === 0 || seenConcepts.has(key)) {
            return false
        }
        seenConcepts.add(key)
        return true
    })

    // Restrict broad multi-concept expansion only. Short, specific queries
    // often have one literal match and paraphrased or abbreviated modifiers.
    // Keep alternatives grouped without changing the terms used for ranking.
    return uniqueConcepts.length >= SEARCH_PRE_PAGINATION_COVERAGE_MIN_TERMS
        ? uniqueConcepts.slice(0, MAX_SEARCH_SIGNAL_GROUPS)
        : undefined
}

export function countSearchQueryTerms(query: string): number {
    let count = 0

    for (const token of tokenizeQuery(query)) {
        const cleanedTerm = preprocessSearchQuery(token.term)
        if (cleanedTerm.length === 0) {
            continue
        }

        if (token.quoted) {
            count += 1
            continue
        }

        count += cleanedTerm.split(/\s+/).filter(Boolean).length
    }

    return count
}

export function isLikelyNaturalLanguageSearchQuery(query: string): boolean {
    const trimmedQuery = query.trim()
    if (trimmedQuery.length === 0) {
        return false
    }

    if (countSearchQueryTerms(trimmedQuery) >= MIN_SEARCH_RERANK_TERM_COUNT) {
        return true
    }

    return CONVERSATIONAL_SEARCH_PATTERNS.some((pattern) =>
        pattern.test(trimmedQuery),
    )
}

export function shouldEnableSearchRerank(query?: string): boolean {
    return Boolean(query?.trim())
}
