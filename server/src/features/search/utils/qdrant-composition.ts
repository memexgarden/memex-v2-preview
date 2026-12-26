import type { QdrantCandidateQueries } from "./qdrant-candidate-queries";
import type { QdrantCandidates } from "./collect-qdrant-candidates";
import { clampCosine } from "./search-retrieval-helpers";
import type { StrictNamedEntityChunkRequirement } from "./strict-named-entity-filter";
import type { QdrantChunkScore } from "../types";

/** The payload with which the database ranks the candidates. */
export function buildCompositionPayload(params: {
  userId: string;
  payload: Record<string, unknown>;
  ranking: Record<string, unknown>;
  candidates: Omit<QdrantCandidates, "groupResults" | "denseChunkResults">;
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
    strictNamedEntityChunkRequirements,
    candidatesInScope,
    pageMembershipCheck,
  } = params;
  const { lexical, matchEvidence, dense, anchorScores, anchorIds } =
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
      // Postgres resolves canonical content_entity_id and chunk_type from
      // content_search_chunks using index 0 (chunk id) and index 3 (score).
      internalVectorChunkScores: dense.map((hit: QdrantChunkScore) => [
        hit.id,
        "",
        "default",
        clampCosine(hit.score),
      ]),
      ...(matchEvidence ? { internalCoverageTermChunkIds: matchEvidence } : {}),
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
  candidates: Pick<
    QdrantCandidates,
    "lexical" | "denseChunkResults" | "groupResults"
  >;
  /** The lowest score of the query that qualifies, if a score decides. */
  vectorCutoff?: number;
}): boolean {
  const { lexicalQuery, denseChunkQueries, denseQueries, anchorStart } =
    params.queries;
  const { lexical, denseChunkResults, groupResults } = params.candidates;
  const { vectorCutoff } = params;
  return (
    lexical.length === lexicalQuery?.limit ||
    denseChunkResults.some(
      (chunks, index) =>
        chunks.length === denseChunkQueries[index].limit &&
        (index >= anchorStart ||
          vectorCutoff == null ||
          clampCosine(chunks[chunks.length - 1].score) >= vectorCutoff),
    ) ||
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
