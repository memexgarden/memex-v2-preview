import type { SearchRerankCandidateSummary } from './types'

/**
 * The candidates as the rerank model reads them. Short ids, because the model
 * writes every id back and output tokens cost the most. Retrieval scores and
 * chunk positions are left out: the instructions never use them.
 */
export function toRerankPromptCandidates(
    candidates: SearchRerankCandidateSummary[],
) {
    return candidates.map((candidate, index) => ({
        ...candidate,
        id: `c${index + 1}`,
        evidence: candidate.evidence.map((evidence) => ({
            ...(evidence.namedEntityEvidence
                ? { namedEntityEvidence: evidence.namedEntityEvidence }
                : {}),
            chunks: evidence.chunks.map(({ role, type, text }) => ({
                role,
                type,
                text,
            })),
        })),
    }))
}
