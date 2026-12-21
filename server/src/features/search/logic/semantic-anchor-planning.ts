import {
    isMemoryStyleSearchQuery,
    preprocessSearchQuery,
    type SearchAnchorEmbedding,
    type SearchIntentConfidence,
    type SearchPhraseGroup,
} from '@app/common/features/search/utils'
import type {
    SearchRetrievalDebug,
    SearchRetrievalDebugResultScore,
    SemanticAnchorEligibilityMode,
} from '@app/common/features/cloud-functions/services/types'
import { getEnv } from '../../../utils/env'

const MAX_SEMANTIC_ANCHOR_EMBEDDINGS = 3
const DEFAULT_SEMANTIC_ANCHOR_EMBEDDINGS = 2
const MIN_SEMANTIC_ANCHOR_EMBEDDING_WEIGHT = 0.35
const MIN_SEMANTIC_ANCHOR_EMBEDDING_TERMS = 2
const MAX_SEMANTIC_ANCHOR_EMBEDDING_TERMS = 5
const EXPLICIT_SEMANTIC_RELATION_PATTERNS = [
    /\bbetween\s+\S.+\s+and\s+\S/i,
    /\b(?:compare|comparison|difference)\b.+\b(?:with|to|between)\b/i,
    /\b\S.+\s+(?:vs\.?|versus)\s+\S/i,
    /\b(?:effect|impact|influence)\s+of\s+\S.+\s+on\s+\S/i,
    /\bfrom\s+\S.+\s+to\s+\S/i,
    /\b\S.+\s+(?:affects?|causes?|leads?\s+to|becomes?|turns?\s+into|connects?\s+to|links?\s+(?:to|with))\s+\S/i,
    /\b\S.+\s+using\s+\S/i,
]
const HIGH_CONFIDENCE_MULTI_CONCEPT_PATTERNS = [
    /\b(?:and|but|while|with)\b/i,
    /[,;:]\s*\S/i,
]
const SEMANTIC_ANCHOR_CONNECTOR_TERMS = new Set([
    'are',
    'be',
    'been',
    'being',
    'is',
    'like',
    'said',
    'saying',
    'says',
    'there',
    'was',
    'were',
    'where',
    'which',
    'who',
    'whom',
    'whose',
])

export const SEMANTIC_ANCHOR_ELIGIBILITY_VERSION =
    'semantic-anchor-eligibility-v2'
export const SEMANTIC_ANCHOR_RETRIEVAL_CONFIDENCE_VERSION =
    'semantic-anchor-retrieval-confidence-v2'
export const SEMANTIC_ANCHOR_MAX_WEAK_TOP_WEIGHTED_EVIDENCE = 3

const parseSemanticAnchorEligibilityMode = (
    value: string | undefined,
): SemanticAnchorEligibilityMode =>
    value?.trim().toLowerCase() === 'explicit_relation_and_memory_only'
        ? 'explicit_relation_and_memory_only'
        : value?.trim().toLowerCase() === 'retrieval_confidence'
          ? 'retrieval_confidence'
          : 'retrieval_confidence'

export const getSemanticAnchorEligibilityMode =
    (): SemanticAnchorEligibilityMode =>
        parseSemanticAnchorEligibilityMode(
            getEnv('SEARCH_SEMANTIC_ANCHOR_ELIGIBILITY_MODE'),
        )

export type SemanticAnchorEmbeddingInput = Pick<
    SearchAnchorEmbedding,
    'key' | 'kind' | 'text' | 'weight'
> & {
    order: number
    score: number
    terms: string[]
}

const normalizeSemanticAnchorEmbeddingText = (text: string): string =>
    preprocessSearchQuery(text).toLowerCase()

export const resolveSemanticAnchorEligibility = (params: {
    query?: string
    strictIntentApplied?: boolean
    intentConfidence?: SearchIntentConfidence
    candidateCount: number
    mode?: SemanticAnchorEligibilityMode
}): NonNullable<SearchRetrievalDebug['semanticAnchorEligibility']> => {
    const query = params.query?.trim()
    const mode = params.mode ?? getSemanticAnchorEligibilityMode()
    const ineligible = {
        eligible: false,
        reason: 'none' as const,
        candidateCount: params.candidateCount,
        mode,
        version: SEMANTIC_ANCHOR_ELIGIBILITY_VERSION,
    }
    if (
        !query ||
        params.strictIntentApplied !== true ||
        params.candidateCount === 0
    ) {
        return ineligible
    }

    if (isMemoryStyleSearchQuery(query)) {
        return {
            eligible: true,
            reason: 'memory_query',
            candidateCount: params.candidateCount,
            mode,
            version: SEMANTIC_ANCHOR_ELIGIBILITY_VERSION,
        }
    }
    if (
        EXPLICIT_SEMANTIC_RELATION_PATTERNS.some((pattern) =>
            pattern.test(query),
        )
    ) {
        return {
            eligible: true,
            reason: 'explicit_relation',
            candidateCount: params.candidateCount,
            mode,
            version: SEMANTIC_ANCHOR_ELIGIBILITY_VERSION,
        }
    }
    if (
        params.intentConfidence === 'high' &&
        params.candidateCount >= 2 &&
        HIGH_CONFIDENCE_MULTI_CONCEPT_PATTERNS.some((pattern) =>
            pattern.test(query),
        )
    ) {
        if (mode === 'explicit_relation_and_memory_only') {
            return {
                ...ineligible,
                suppressedReason: 'high_confidence_multi_concept',
            }
        }
        return {
            eligible: true,
            reason: 'high_confidence_multi_concept',
            candidateCount: params.candidateCount,
            mode,
            version: SEMANTIC_ANCHOR_ELIGIBILITY_VERSION,
        }
    }

    return ineligible
}

export const getSemanticAnchorEmbeddingLimit = (
    eligibility: NonNullable<SearchRetrievalDebug['semanticAnchorEligibility']>,
): number =>
    eligibility.reason === 'memory_query' ||
    eligibility.reason === 'high_confidence_multi_concept'
        ? MAX_SEMANTIC_ANCHOR_EMBEDDINGS
        : DEFAULT_SEMANTIC_ANCHOR_EMBEDDINGS

const getSemanticAnchorEmbeddingScore = (params: {
    weight: number
    terms: string[]
}): number => {
    const connectorPenalty =
        params.terms.filter((term) => SEMANTIC_ANCHOR_CONNECTOR_TERMS.has(term))
            .length * 0.2
    const termSpecificityBonus = Math.min(params.terms.length, 4) * 0.01

    return params.weight + termSpecificityBonus - connectorPenalty
}

const addSelectedSemanticAnchorEmbeddingInput = (params: {
    input: SemanticAnchorEmbeddingInput
    selectedInputs: SemanticAnchorEmbeddingInput[]
    selectedTerms: Set<string>
}): void => {
    params.selectedInputs.push(params.input)
    for (const term of params.input.terms) {
        params.selectedTerms.add(term)
    }
}

export const selectSemanticAnchorEmbeddingInputs = (params: {
    phraseGroups?: SearchPhraseGroup[]
    limit?: number
}): SemanticAnchorEmbeddingInput[] => {
    const seenTexts = new Set<string>()
    const candidates: SemanticAnchorEmbeddingInput[] = []
    const limit = params.limit ?? MAX_SEMANTIC_ANCHOR_EMBEDDINGS

    for (const [order, phraseGroup] of (params.phraseGroups ?? []).entries()) {
        if (phraseGroup.weight < MIN_SEMANTIC_ANCHOR_EMBEDDING_WEIGHT) {
            continue
        }

        const text = normalizeSemanticAnchorEmbeddingText(phraseGroup.phrase)
        const terms = text.split(/\s+/).filter(Boolean)
        if (
            terms.length < MIN_SEMANTIC_ANCHOR_EMBEDDING_TERMS ||
            terms.length > MAX_SEMANTIC_ANCHOR_EMBEDDING_TERMS ||
            seenTexts.has(text)
        ) {
            continue
        }

        seenTexts.add(text)
        candidates.push({
            key: text,
            kind: 'phrase',
            text,
            weight: phraseGroup.weight,
            order,
            score: getSemanticAnchorEmbeddingScore({
                weight: phraseGroup.weight,
                terms,
            }),
            terms,
        })
    }

    const orderedCandidates = candidates.sort((left, right) => {
        const scoreDelta = right.score - left.score
        if (Math.abs(scoreDelta) > 0.000001) {
            return scoreDelta
        }

        const weightDelta = right.weight - left.weight
        if (Math.abs(weightDelta) > 0.000001) {
            return weightDelta
        }

        return left.order - right.order
    })

    const selectedInputs: SemanticAnchorEmbeddingInput[] = []
    const selectedTerms = new Set<string>()
    const overlappingInputs: SemanticAnchorEmbeddingInput[] = []

    // Prefer phrase coverage over adjacent overlapping bigrams; otherwise broad
    // phrases can crowd out a later high-signal phrase under the small cap.
    for (const input of orderedCandidates) {
        if (selectedInputs.length >= limit) {
            break
        }

        const overlapsSelectedTerm = input.terms.some((term) =>
            selectedTerms.has(term),
        )
        if (overlapsSelectedTerm) {
            overlappingInputs.push(input)
            continue
        }

        addSelectedSemanticAnchorEmbeddingInput({
            input,
            selectedInputs,
            selectedTerms,
        })
    }

    for (const input of overlappingInputs) {
        if (selectedInputs.length >= limit) {
            break
        }

        addSelectedSemanticAnchorEmbeddingInput({
            input,
            selectedInputs,
            selectedTerms,
        })
    }

    return selectedInputs.sort((left, right) => left.order - right.order)
}

export type SemanticAnchorRetrievalConfidenceDebug = NonNullable<
    SearchRetrievalDebug['semanticAnchorRetrievalConfidence']
>

export const resolveSemanticAnchorRetrievalConfidence = (params: {
    resultCount: number
    resultScores: SearchRetrievalDebugResultScore[]
}): Pick<
    SemanticAnchorRetrievalConfidenceDebug,
    'decisionReason' | 'firstPass'
> & { shouldEscalate: boolean } => {
    if (params.resultCount === 0) {
        return {
            shouldEscalate: true,
            decisionReason: 'no_results',
            firstPass: { resultCount: 0 },
        }
    }

    const topRanking = params.resultScores[0]?.ranking
    if (!topRanking) {
        return {
            shouldEscalate: true,
            decisionReason: 'missing_ranking_evidence',
            firstPass: { resultCount: params.resultCount },
        }
    }

    const topWeightedAnchorEvidence = topRanking.weightedAnchorEvidence
    const shouldEscalate =
        topWeightedAnchorEvidence <=
        SEMANTIC_ANCHOR_MAX_WEAK_TOP_WEIGHTED_EVIDENCE

    return {
        shouldEscalate,
        decisionReason: shouldEscalate
            ? 'weak_top_anchor_evidence'
            : 'strong_top_anchor_evidence',
        firstPass: {
            resultCount: params.resultCount,
            topWeightedAnchorEvidence,
            topExactAnchorWeight: topRanking.exactAnchorWeight,
            topExactPhraseWeight: topRanking.exactPhraseWeight,
            topNormalizedFtsScore: topRanking.normalizedFtsScore,
        },
    }
}
