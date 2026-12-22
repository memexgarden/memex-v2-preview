import type { QdrantSearchStorage } from "../storage/qdrant-search-storage";
import type {
  QdrantCandidateQueries,
  QdrantSemanticAnchor,
} from "./qdrant-candidate-queries";
import { queryDenseGroups } from "./qdrant-dense-groups";
import type {
  QdrantChunkScore,
  QdrantSearchGroup,
  QdrantSearchHit,
} from "./qdrant-search-types";
import { clampCosine } from "./search-retrieval-helpers";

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
  /** For each coverage word, the keyword chunks that contain it. */
  coverageTermHits: QdrantChunkScore[][];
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
    QdrantSearchStorage,
    "queryBatch" | "queryChunkScores" | "queryGroupsBatch"
  >;
  queries: QdrantCandidateQueries;
  embedding?: number[];
  anchors: QdrantSemanticAnchor[];
  coverageTerms: string[];
  signal?: AbortSignal;
}): Promise<QdrantCandidates> {
  const { qdrant, embedding, anchors, coverageTerms, signal } = params;
  const { lexicalQuery, denseQueries, anchorStart } = params.queries;
  const lexicalHits = lexicalQuery
    ? qdrant.queryChunkScores(lexicalQuery, {
        signal,
      })
    : Promise.resolve([]);
  // Per coverage word, the keyword chunks that contain it, as ids
  // only. Postgres maps them to their documents.
  const coverageHits = lexicalHits.then((hits) => {
    const hitIds = hits.map((hit) => hit.id);
    return Promise.all(
      coverageTerms.map((term) =>
        hitIds.length > 0
          ? qdrant.queryChunkScores(
              {
                kind: "lexical",
                text: term,
                // hitIds came from the scoped
                // keyword query, so they are in scope.
                filter: { must: [{ has_id: hitIds }] },
                limit: hitIds.length,
              },
              { signal },
            )
          : [],
      ),
    );
  });
  const [lexical, groupResults, coverageTermHits] = await Promise.all([
    lexicalHits,
    queryDenseGroups(qdrant, denseQueries, signal),
    coverageHits,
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
    coverageTermHits,
    groupResults,
    dense,
    anchorScores,
    anchorIds,
  };
}
