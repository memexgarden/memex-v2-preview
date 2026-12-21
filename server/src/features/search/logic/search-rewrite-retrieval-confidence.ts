import type { SearchRetrievalDebugResultScore } from '@app/common/features/cloud-functions/services/types'

export const SEARCH_REWRITE_RETRIEVAL_CONFIDENCE_VERSION =
    'search-rewrite-retrieval-confidence-v1'
export const SEARCH_REWRITE_MIN_STRONG_TERM_COVERAGE = 0.75
export const SEARCH_REWRITE_MIN_STRONG_NORMALIZED_FTS_SCORE = 0.55
export const SEARCH_REWRITE_MIN_STRONG_NORMALIZED_VECTOR_SCORE = 0.5
export const SEARCH_REWRITE_MIN_CROSS_CHANNEL_FTS_SCORE = 0.9
export const SEARCH_REWRITE_MIN_CROSS_CHANNEL_VECTOR_SCORE = 0.9

export type SearchRewriteRetrievalConfidenceDecision = {
    shouldRewrite: boolean
    decisionReason:
        | 'strong_term_coverage'
        | 'strong_cross_channel_agreement'
        | 'weak_term_coverage'
        | 'weak_lexical_evidence'
        | 'weak_semantic_evidence'
        | 'missing_ranking_evidence'
        | 'no_results'
    firstPass: {
        resultCount: number
        queryTermCount: number
        topCoveredTermCount?: number
        topTermCoverage?: number
        topNormalizedFtsScore?: number
        topNormalizedVectorScore?: number
    }
}

const normalizeTerms = (terms: string[]): Set<string> =>
    new Set(
        terms.flatMap(
            (term) =>
                term
                    .normalize('NFKC')
                    .toLowerCase()
                    .match(/[\p{L}\p{N}]+/gu) ?? [],
        ),
    )

const normalizeCoverageTerm = (term: string): string => {
    if (term.length > 3 && term.endsWith('es')) {
        return term.slice(0, -2)
    }
    if (term.length > 3 && term.endsWith('s')) {
        return term.slice(0, -1)
    }
    return term
}

export const resolveSearchRewriteRetrievalConfidence = (params: {
    query: string
    resultCount: number
    resultScores: SearchRetrievalDebugResultScore[]
    topRankingCoveredTerms?: string[]
    allowCrossChannelAgreement?: boolean
}): SearchRewriteRetrievalConfidenceDecision => {
    const queryTerms = new Set(
        [...normalizeTerms([params.query])].map(normalizeCoverageTerm),
    )
    const queryTermCount = queryTerms.size
    if (params.resultCount === 0) {
        return {
            shouldRewrite: true,
            decisionReason: 'no_results',
            firstPass: { resultCount: 0, queryTermCount },
        }
    }

    const topRanking = params.resultScores[0]?.ranking
    if (!topRanking || queryTermCount === 0 || !params.topRankingCoveredTerms) {
        return {
            shouldRewrite: true,
            decisionReason: 'missing_ranking_evidence',
            firstPass: { resultCount: params.resultCount, queryTermCount },
        }
    }

    const coveredTerms = new Set(
        [...normalizeTerms(params.topRankingCoveredTerms)].map(
            normalizeCoverageTerm,
        ),
    )
    const topCoveredTermCount = [...queryTerms].filter((term) =>
        coveredTerms.has(term),
    ).length
    const topTermCoverage = Math.min(1, topCoveredTermCount / queryTermCount)
    const firstPass = {
        resultCount: params.resultCount,
        queryTermCount,
        topCoveredTermCount,
        topTermCoverage,
        topNormalizedFtsScore: topRanking.normalizedFtsScore,
        topNormalizedVectorScore: topRanking.normalizedVectorScore,
    }

    const hasStrongTermCoverage =
        topTermCoverage >= SEARCH_REWRITE_MIN_STRONG_TERM_COVERAGE &&
        topRanking.normalizedFtsScore >=
            SEARCH_REWRITE_MIN_STRONG_NORMALIZED_FTS_SCORE &&
        topRanking.normalizedVectorScore >=
            SEARCH_REWRITE_MIN_STRONG_NORMALIZED_VECTOR_SCORE
    const hasStrongCrossChannelAgreement =
        params.allowCrossChannelAgreement !== false &&
        topRanking.normalizedFtsScore >=
            SEARCH_REWRITE_MIN_CROSS_CHANNEL_FTS_SCORE &&
        topRanking.normalizedVectorScore >=
            SEARCH_REWRITE_MIN_CROSS_CHANNEL_VECTOR_SCORE
    if (hasStrongTermCoverage || hasStrongCrossChannelAgreement) {
        return {
            shouldRewrite: false,
            decisionReason: hasStrongTermCoverage
                ? 'strong_term_coverage'
                : 'strong_cross_channel_agreement',
            firstPass,
        }
    }
    if (topTermCoverage < SEARCH_REWRITE_MIN_STRONG_TERM_COVERAGE) {
        return {
            shouldRewrite: true,
            decisionReason: 'weak_term_coverage',
            firstPass,
        }
    }
    if (
        topRanking.normalizedFtsScore <
        SEARCH_REWRITE_MIN_STRONG_NORMALIZED_FTS_SCORE
    ) {
        return {
            shouldRewrite: true,
            decisionReason: 'weak_lexical_evidence',
            firstPass,
        }
    }
    if (
        topRanking.normalizedVectorScore <
        SEARCH_REWRITE_MIN_STRONG_NORMALIZED_VECTOR_SCORE
    ) {
        return {
            shouldRewrite: true,
            decisionReason: 'weak_semantic_evidence',
            firstPass,
        }
    }

    return {
        shouldRewrite: false,
        decisionReason: 'strong_term_coverage',
        firstPass,
    }
}
