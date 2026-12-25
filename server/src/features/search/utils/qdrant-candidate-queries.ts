import type { QdrantDenseGroupedSearchQuery } from "./qdrant-dense-groups";
import { parseEmbedding, record } from "./search-retrieval-helpers";
import type { QdrantSearchQuery } from "../types";
import type { QdrantContentScope } from "../logic/types";

export const MAX_GROUP_CANDIDATE_LIMIT = 4_000;
// The largest keyword pool the grouped search used to send (4,000 documents ×
// 3 chunks); Postgres rejects more than 20,000.
const MAX_LEXICAL_CHUNK_CANDIDATES = 12_000;
// Page-1 candidate pools run as single-step chunk-level dense queries (no
// group_by or per-document queryBatch) and let Postgres group chunks via its
// covering index. Wider pools (deep session pools, date-sorted queries) keep
// grouped document discovery so long documents cannot crowd out deep pages.
const MAX_SINGLE_STEP_DENSE_CANDIDATE_LIMIT = 512;
const MAX_SINGLE_STEP_DENSE_CHUNKS = 1_024;
const SINGLE_STEP_DENSE_CHUNKS_PER_DOC = 2;

export interface QdrantSemanticAnchor {
  key: string;
  kind: "anchor" | "phrase";
  weight: number;
  vector: number[];
}

export interface QdrantCandidateQueries {
  lexicalQuery?: QdrantSearchQuery;
  /** Single-step dense chunk queries (used for page-1 candidate pools). */
  denseChunkQueries: QdrantSearchQuery[];
  /** Two-step grouped dense queries (used for wide/date-sorted pools). */
  denseQueries: QdrantDenseGroupedSearchQuery[];
  /** Index of the named-entity-scoped dense query, when present. */
  namedEntityDenseIndex?: number;
  /** The dense queries from this index on are the queries of the anchors. */
  anchorStart: number;
}

function resolveParentChunkCap(section: unknown): number {
  const raw = Number(record(section).parentChunkCap);
  if (!Number.isFinite(raw)) return 3;
  return Math.min(20, Math.max(1, Math.round(raw)));
}

export function readSemanticAnchors(value: unknown): QdrantSemanticAnchor[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((anchor) => {
    const candidate = record(anchor);
    const vector = parseEmbedding(candidate.embedding);
    const key =
      typeof candidate.key === "string"
        ? candidate.key.trim().toLowerCase()
        : "";
    if (!vector || !key) return [];
    const kind = candidate.kind === "phrase" ? "phrase" : "anchor";
    const rawWeight = Number(candidate.weight ?? 1);
    return [
      {
        key,
        kind,
        weight: Number.isFinite(rawWeight)
          ? Math.max(Math.min(rawWeight, 1), 0.000001)
          : 1,
        vector,
      },
    ];
  });
}

/** The page of a search and the target candidate pool size for its first round. */
export function readCandidateLimits(params: {
  payload: Record<string, unknown>;
  ranking: Record<string, unknown>;
}): {
  limit: number;
  fixedCandidateLimit?: number;
  candidateLimit: number;
} {
  const { payload, ranking } = params;
  const limit = Math.max(1, Number(payload.p_limit ?? 30));
  const offset = Math.max(0, Number(payload.p_offset ?? 0));
  if (!Number.isSafeInteger(limit) || !Number.isSafeInteger(offset))
    throw new Error("Invalid search pagination");
  // A caller that ranks a whole result list names its candidate pool size.
  // Pools up to MAX_SINGLE_STEP_DENSE_CANDIDATE_LIMIT convert that size into
  // a chunk budget (SINGLE_STEP_DENSE_CHUNKS_PER_DOC chunks per target doc)
  // for single-step dense search; wider pools query unique content_id groups.
  // Fixed pools are never widened by the refill loop.
  const requestedCandidateLimit = Number(ranking.internalCandidateLimit);
  const fixedCandidateLimit =
    Number.isSafeInteger(requestedCandidateLimit) && requestedCandidateLimit > 0
      ? Math.min(MAX_GROUP_CANDIDATE_LIMIT, requestedCandidateLimit)
      : undefined;
  const isDateSort =
    payload.p_sort_by === "date-asc" || payload.p_sort_by === "date-desc";
  // Growing the pool between date-sorted pages admits newer matches into
  // later pages. Use the full supported group pool for chronological pages.
  const candidateLimit =
    fixedCandidateLimit ??
    (isDateSort
      ? MAX_GROUP_CANDIDATE_LIMIT
      : Math.min(
          MAX_GROUP_CANDIDATE_LIMIT,
          Math.max(256, (offset + limit) * 4),
        ));
  return { limit, fixedCandidateLimit, candidateLimit };
}

export function buildCandidateQueries(params: {
  text: string;
  embedding?: number[];
  scope: Pick<QdrantContentScope, "filter" | "namedEntityContentIds">;
  anchors: QdrantSemanticAnchor[];
  ranking: Record<string, unknown>;
  candidateLimit: number;
}): QdrantCandidateQueries {
  const { text, embedding, scope, anchors, ranking, candidateLimit } = params;
  // Postgres keeps each document's best `fts.parentChunkCap` keyword
  // chunks, so ask for twice that many chunks per requested document:
  // documents with more matching chunks than the cap use up the rest.
  const lexicalChunksPerDocument = resolveParentChunkCap(ranking.fts) * 2;
  // Dense scoring multiplies raw cosine similarity by chunk_type weight
  // (e.g. title = 3.0 vs body = 0.8), so request a small buffer above
  // vector.parentChunkCap per document.
  const vectorGroupSize = Math.min(
    20,
    resolveParentChunkCap(ranking.vector) + 2,
  );
  // Keyword candidates are chunk ids and scores only. Postgres reads
  // each chunk's document from content_search_chunks and groups them,
  // so Qdrant does not read point payloads for them.
  const lexicalQuery: QdrantSearchQuery | undefined = text
    ? {
        kind: "lexical",
        text,
        filter: scope.filter,
        limit: Math.min(
          MAX_LEXICAL_CHUNK_CANDIDATES,
          candidateLimit * lexicalChunksPerDocument,
        ),
      }
    : undefined;
  const useSingleStepDense =
    candidateLimit <= MAX_SINGLE_STEP_DENSE_CANDIDATE_LIMIT;
  const denseChunkQueries: QdrantSearchQuery[] = [];
  const denseQueries: QdrantDenseGroupedSearchQuery[] = [];
  let namedEntityDenseIndex: number | undefined;
  let anchorStart = 0;

  if (useSingleStepDense) {
    const chunkBudget = Math.min(
      MAX_SINGLE_STEP_DENSE_CHUNKS,
      candidateLimit * SINGLE_STEP_DENSE_CHUNKS_PER_DOC,
    );
    const primaryLimit = scope.namedEntityContentIds.length
      ? Math.min(chunkBudget, Math.floor(MAX_SINGLE_STEP_DENSE_CHUNKS / 2))
      : chunkBudget;
    if (embedding) {
      denseChunkQueries.push({
        kind: "dense",
        vector: embedding,
        filter: scope.filter,
        limit: primaryLimit,
        hnswEf: Math.min(512, primaryLimit),
        quantizationRescore: false,
      });
      if (scope.namedEntityContentIds.length) {
        namedEntityDenseIndex = denseChunkQueries.length;
        denseChunkQueries.push({
          kind: "dense",
          vector: embedding,
          filter: {
            must: [
              scope.filter,
              {
                key: "content_id",
                match: { any: scope.namedEntityContentIds },
              },
            ],
          },
          limit: primaryLimit,
          hnswEf: Math.min(512, primaryLimit),
          quantizationRescore: false,
        });
      }
    }
    anchorStart = denseChunkQueries.length;
    const anchorLimit = anchors.length
      ? Math.min(512, Math.max(64, Math.floor(chunkBudget / anchors.length)))
      : 0;
    for (const anchor of anchors) {
      denseChunkQueries.push({
        kind: "dense",
        vector: anchor.vector,
        filter: scope.filter,
        limit: anchorLimit,
        hnswEf: Math.min(256, anchorLimit),
        quantizationRescore: false,
        scoreThreshold: Number(ranking.semanticAnchorThreshold ?? 0.7),
      });
    }
  } else {
    const vectorLimit = scope.namedEntityContentIds.length
      ? Math.min(candidateLimit, Math.floor(MAX_GROUP_CANDIDATE_LIMIT / 2))
      : candidateLimit;
    if (embedding) {
      denseQueries.push({
        kind: "dense",
        vector: embedding,
        filter: scope.filter,
        limit: vectorLimit,
        groupBy: "content_id",
        groupSize: vectorGroupSize,
      });
      if (scope.namedEntityContentIds.length) {
        namedEntityDenseIndex = denseQueries.length;
        denseQueries.push({
          kind: "dense",
          vector: embedding,
          filter: {
            must: [
              scope.filter,
              {
                key: "content_id",
                match: { any: scope.namedEntityContentIds },
              },
            ],
          },
          limit: vectorLimit,
          groupBy: "content_id",
          groupSize: vectorGroupSize,
        });
      }
    }
    anchorStart = denseQueries.length;
    for (const anchor of anchors)
      denseQueries.push({
        kind: "dense",
        vector: anchor.vector,
        filter: scope.filter,
        limit: Math.min(
          candidateLimit,
          Math.max(1, Math.floor(MAX_GROUP_CANDIDATE_LIMIT / anchors.length)),
        ),
        groupBy: "content_id",
        groupSize: vectorGroupSize,
        scoreThreshold: Number(ranking.semanticAnchorThreshold ?? 0.7),
      });
  }
  return {
    lexicalQuery,
    denseChunkQueries,
    denseQueries,
    namedEntityDenseIndex,
    anchorStart,
  };
}
