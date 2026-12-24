import type { QdrantSearchStorageInterface } from "../storage/types";
import type {
  QdrantCandidateQueries,
  QdrantSemanticAnchor,
} from "./qdrant-candidate-queries";
import {
  collectMatchEvidence,
  type SearchMatchChunks,
} from "./collect-match-evidence";
import type { SearchMatchPlan } from "./search-match-plan";
import { queryDenseGroups } from "./qdrant-dense-groups";
import { clampCosine } from "./search-retrieval-helpers";
import type {
  QdrantSearchHit,
  QdrantChunkScore,
  QdrantSearchGroup,
} from "../types";

interface QdrantSemanticAnchorScore {
  search_chunk_id: string;
  anchor_key: string;
  anchor_kind: "anchor" | "phrase";
  weight: number;
  semantic_score: number;
}

export interface QdrantCandidates {
  /** The keyword chunks, best first. */
  lexical: QdrantChunkScore[];
  /** For each part of the match plan, the keyword chunks that contain it. */
  matchEvidence?: SearchMatchChunks[];
  /** The result of each dense query. */
  groupResults: QdrantSearchGroup[][];
  /** The chunks with a score for the full query. */
  dense: QdrantSearchHit[];
  anchorScores: QdrantSemanticAnchorScore[];
  anchorIds: string[];
}

/** Reads one round of candidates from Qdrant. */
export async function collectQdrantCandidates(params: {
  qdrant: Pick<
    QdrantSearchStorageInterface,
    "queryBatch" | "queryChunkScores" | "queryGroupsBatch"
  >;
  queries: QdrantCandidateQueries;
  embedding?: number[];
  anchors: QdrantSemanticAnchor[];
  matchPlan?: SearchMatchPlan;
  getSearchChunkTexts: Parameters<
    typeof collectMatchEvidence
  >[0]["getSearchChunkTexts"];
  signal?: AbortSignal;
}): Promise<QdrantCandidates> {
  const { qdrant, embedding, anchors, matchPlan, signal } = params;
  const { lexicalQuery, denseQueries, anchorStart } = params.queries;
  const lexicalHits = lexicalQuery
    ? qdrant.queryChunkScores(lexicalQuery, {
        signal,
      })
    : Promise.resolve([]);
  // As ids only. Postgres maps them to their documents.
  const matchEvidenceRead = matchPlan
    ? lexicalHits.then((hits) =>
        collectMatchEvidence({
          plan: matchPlan,
          lexical: hits,
          qdrant,
          getSearchChunkTexts: params.getSearchChunkTexts,
          signal,
        }),
      )
    : undefined;
  const [lexical, groupResults, matchEvidence] = await Promise.all([
    lexicalHits,
    queryDenseGroups(qdrant, denseQueries, signal),
    matchEvidenceRead,
  ]);
  const denseById = new Map(
    groupResults
      .slice(0, anchorStart)
      .flatMap((groups) => groups.flatMap((group) => group.hits))
      .map((hit) => [hit.id, hit]),
  );
  const semanticAnchorScores = new Map<string, QdrantSemanticAnchorScore>();
  for (const [index, anchorGroups] of groupResults
    .slice(anchorStart)
    .entries()) {
    const anchor = anchors[index];
    if (!anchor) continue;
    for (const group of anchorGroups) {
      for (const hit of group.hits) {
        const score: QdrantSemanticAnchorScore = {
          search_chunk_id: hit.id,
          anchor_key: anchor.key,
          anchor_kind: anchor.kind,
          weight: anchor.weight,
          semantic_score: clampCosine(hit.score),
        };
        const scoreKey = `${score.search_chunk_id}:${score.anchor_key}:${score.anchor_kind}`;
        const existing = semanticAnchorScores.get(scoreKey);
        if (!existing || score.semantic_score > existing.semantic_score) {
          semanticAnchorScores.set(scoreKey, score);
        }
      }
    }
  }
  const anchorScores = [...semanticAnchorScores.values()];
  const anchorIds = [
    ...new Set(anchorScores.map((score) => score.search_chunk_id)),
  ];
  const anchorOnlyIds = anchorIds.filter((id) => !denseById.has(id));
  if (embedding && anchorOnlyIds.length) {
    const [rescored] = await qdrant.queryBatch(
      [
        {
          kind: "dense",
          vector: embedding,
          // The anchor queries were scoped, so their
          // chunk ids are in scope.
          filter: { must: [{ has_id: anchorOnlyIds }] },
          limit: anchorOnlyIds.length,
        },
      ],
      { signal },
    );
    for (const hit of rescored) denseById.set(hit.id, hit);
  }
  const dense = [...denseById.values()];
  return {
    lexical,
    matchEvidence,
    groupResults,
    dense,
    anchorScores,
    anchorIds,
  };
}
