import { Effect } from "effect";
import { readEffect } from "../../core/utils/read-effect";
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
import {
  queryDenseGroupsEffect,
  type QdrantDenseSearchGroup,
} from "./qdrant-dense-groups";
import { clampCosine } from "./search-retrieval-helpers";
import type { QdrantChunkScore, QdrantSearchQuery } from "../types";

const MAX_NAMED_ENTITY_MEMBERSHIP_IDS = 1_000;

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
  /** The result of each single-step dense chunk query. */
  denseChunkResults: QdrantChunkScore[][];
  /** The result of each grouped dense query. */
  groupResults: QdrantDenseSearchGroup[][];
  /** The chunks with a score for the full query. */
  dense: QdrantChunkScore[];
  /** Chunk IDs in `dense` that belong to a named-entity document. */
  namedEntityDenseIds: string[];
  anchorScores: QdrantSemanticAnchorScore[];
  anchorIds: string[];
}

/** Reads one round of candidates from Qdrant. */
export const collectQdrantCandidates = Effect.fnUntraced(function* (params: {
  qdrant: Pick<
    QdrantSearchStorageInterface,
    "queryChunkScores" | "queryChunkScoresBatch" | "queryGroupsBatch"
  >;
  queries: QdrantCandidateQueries;
  embedding?: number[];
  anchors: QdrantSemanticAnchor[];
  strictNamedEntityContentIds?: string[];
  matchPlan?: SearchMatchPlan;
  getSearchChunkTexts: Parameters<
    typeof collectMatchEvidence
  >[0]["getSearchChunkTexts"];
}): Effect.fn.Return<QdrantCandidates, unknown> {
  const { qdrant, embedding, anchors, strictNamedEntityContentIds, matchPlan } =
    params;
  const {
    lexicalQuery,
    denseChunkQueries,
    denseQueries,
    namedEntityDenseIndex,
    anchorStart,
  } = params.queries;
  const readKeywordHits = Effect.gen(function* () {
    const lexical = lexicalQuery
      ? yield* readEffect((signal) =>
          qdrant.queryChunkScores(lexicalQuery, { signal }),
        )
      : [];
    // As ids only. Postgres maps them to their documents.
    const matchEvidence = matchPlan
      ? yield* collectMatchEvidence({
          plan: matchPlan,
          lexical,
          qdrant,
          getSearchChunkTexts: params.getSearchChunkTexts,
        })
      : undefined;
    return { lexical, matchEvidence };
  });
  const readDenseHits = Effect.gen(function* () {
    if (denseChunkQueries.length > 0) {
      const denseChunkResults =
        yield* qdrant.queryChunkScoresBatch(denseChunkQueries);
      return {
        denseChunkResults,
        groupResults: [] as QdrantDenseSearchGroup[][],
      };
    }
    const groupResults = yield* queryDenseGroupsEffect(qdrant, denseQueries);
    return {
      denseChunkResults: [] as QdrantChunkScore[][],
      groupResults,
    };
  });
  const [{ lexical, matchEvidence }, { denseChunkResults, groupResults }] =
    yield* Effect.all([readKeywordHits, readDenseHits], {
      concurrency: "unbounded",
    });

  const denseResultChunks: QdrantChunkScore[][] =
    denseChunkResults.length > 0
      ? denseChunkResults
      : groupResults.map((groups) => groups.flatMap((group) => group.hits));

  const denseById = new Map<string, QdrantChunkScore>();
  for (const hits of denseResultChunks.slice(0, anchorStart)) {
    for (const hit of hits) {
      const existing = denseById.get(hit.id);
      if (!existing || hit.score > existing.score) {
        denseById.set(hit.id, hit);
      }
    }
  }
  const namedEntityDenseSet = new Set<string>(
    namedEntityDenseIndex != null
      ? (denseResultChunks[namedEntityDenseIndex] ?? []).map((hit) => hit.id)
      : [],
  );
  if (strictNamedEntityContentIds?.length && groupResults.length > 0) {
    const namedEntityContentIdSet = new Set(strictNamedEntityContentIds);
    for (const groups of groupResults.slice(0, anchorStart)) {
      for (const group of groups) {
        if (!namedEntityContentIdSet.has(group.id)) continue;
        for (const hit of group.hits) namedEntityDenseSet.add(hit.id);
      }
    }
  }

  const semanticAnchorScores = new Map<string, QdrantSemanticAnchorScore>();
  for (const [index, anchorHits] of denseResultChunks
    .slice(anchorStart)
    .entries()) {
    const anchor = anchors[index];
    if (!anchor) continue;
    for (const hit of anchorHits) {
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
  const anchorScores = [...semanticAnchorScores.values()];
  const anchorIds = [
    ...new Set(anchorScores.map((score) => score.search_chunk_id)),
  ];
  const anchorOnlyIds = anchorIds.filter((id) => !denseById.has(id));
  const followUpQueries: QdrantSearchQuery[] = [];
  let hasAnchorRescore = false;
  if (embedding && anchorOnlyIds.length) {
    hasAnchorRescore = true;
    followUpQueries.push({
      kind: "dense",
      vector: embedding,
      // The anchor queries were scoped, so their
      // chunk ids are in scope.
      filter: { must: [{ has_id: anchorOnlyIds }] },
      limit: anchorOnlyIds.length,
      quantizationRescore: false,
    });
  }
  if (embedding && strictNamedEntityContentIds?.length) {
    // In grouped mode every dense hit's content_id was already checked via
    // group.id above, so only anchor-only chunks still need membership checks.
    const membershipCandidateIds =
      groupResults.length > 0
        ? anchorOnlyIds
        : [...denseById.keys(), ...anchorOnlyIds];
    const uncheckedIds = membershipCandidateIds.filter(
      (id) => !namedEntityDenseSet.has(id),
    );
    for (
      let i = 0;
      i < uncheckedIds.length;
      i += MAX_NAMED_ENTITY_MEMBERSHIP_IDS
    ) {
      const batchIds = uncheckedIds.slice(
        i,
        i + MAX_NAMED_ENTITY_MEMBERSHIP_IDS,
      );
      followUpQueries.push({
        kind: "dense",
        vector: embedding,
        filter: {
          must: [
            { has_id: batchIds },
            {
              key: "content_id",
              match: { any: strictNamedEntityContentIds },
            },
          ],
        },
        limit: batchIds.length,
        quantizationRescore: false,
      });
    }
  }
  if (followUpQueries.length > 0) {
    const followUpResults =
      yield* qdrant.queryChunkScoresBatch(followUpQueries);
    if (hasAnchorRescore) {
      for (const hit of followUpResults[0] ?? []) denseById.set(hit.id, hit);
    }
    for (const hits of followUpResults.slice(hasAnchorRescore ? 1 : 0)) {
      for (const hit of hits) namedEntityDenseSet.add(hit.id);
    }
  }
  const dense = [...denseById.values()];
  return {
    lexical,
    matchEvidence,
    denseChunkResults,
    groupResults,
    dense,
    namedEntityDenseIds: [...namedEntityDenseSet],
    anchorScores,
    anchorIds,
  };
});
