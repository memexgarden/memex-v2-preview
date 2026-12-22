import type { QdrantCandidateQueries } from "./qdrant-candidate-queries";
import type { QdrantCandidates } from "./collect-qdrant-candidates";
import type { QdrantSearchHit } from "./qdrant-search-types";
import { clampCosine } from "./search-retrieval-helpers";
import type { StrictNamedEntityChunkRequirement } from "./strict-named-entity-filter";

/** The payload with which the database ranks the candidates. */
export function buildCompositionPayload(params: {
  userId: string;
  payload: Record<string, unknown>;
  ranking: Record<string, unknown>;
  candidates: Omit<QdrantCandidates, "groupResults">;
  coverageTerms: string[];
  strictNamedEntityChunkRequirements?: StrictNamedEntityChunkRequirement[];
  candidatesInScope: boolean;
  pageMembershipCheck: boolean;
}): Record<string, unknown> & {
  p_user_id: string;
  p_ranking_config: Record<string, unknown>;
} {
  const {
    payload,
    ranking,
    coverageTerms,
    strictNamedEntityChunkRequirements,
    candidatesInScope,
    pageMembershipCheck,
  } = params;
  const { lexical, coverageTermHits, dense, anchorScores, anchorIds } =
    params.candidates;
  return {
    ...payload,
    p_user_id: params.userId,
    p_ranking_config: {
      ...ranking,
      internalLexicalChunkScores: lexical.map((hit) => ({
        search_chunk_id: hit.id,
        fts_score: hit.score,
      })),
      internalVectorChunkScores: dense.map((hit: QdrantSearchHit) => [
        hit.id,
        hit.payload.content_id,
        hit.payload.chunk_type ?? "default",
        clampCosine(hit.score),
      ]),
      ...(coverageTerms.length > 0
        ? {
            internalCoverageTermChunkIds: coverageTerms.map((term, index) => ({
              term,
              search_chunk_ids: coverageTermHits[index].map((hit) => hit.id),
            })),
          }
        : {}),
      internalSemanticAnchorChunkIds: anchorIds,
      internalSemanticAnchorChunkScores: anchorScores,
      ...(strictNamedEntityChunkRequirements !== undefined
        ? {
            internalNamedEntityStrictChunkRequirements:
              strictNamedEntityChunkRequirements,
          }
        : {}),
      // When candidates are already in scope (Postgres scope
      // ran, or direct user scope has no scope expression),
      // Postgres looks up library entries by ID directly.
      internalCandidatesInScope: candidatesInScope,
      internalPageMembershipCheck: pageMembershipCheck,
    },
  };
}

/** Whether Qdrant has more candidates that can qualify for the results. */
export function hasMoreCandidates(params: {
  queries: QdrantCandidateQueries;
  candidates: Pick<QdrantCandidates, "lexical" | "groupResults">;
  /** The lowest score of the query that qualifies, if a score decides. */
  vectorCutoff?: number;
}): boolean {
  const { lexicalQuery, denseQueries, anchorStart } = params.queries;
  const { lexical, groupResults } = params.candidates;
  const { vectorCutoff } = params;
  return (
    lexical.length === lexicalQuery?.limit ||
    groupResults.some(
      (groups, index) =>
        groups.length === denseQueries[index].limit &&
        (index >= anchorStart ||
          vectorCutoff == null ||
          groups[groups.length - 1].hits.some(
            (hit) => clampCosine(hit.score) >= vectorCutoff,
          )),
    )
  );
}
