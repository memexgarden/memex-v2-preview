import {
  QDRANT_DENSE_VECTOR,
  QDRANT_LEXICAL_VECTOR,
} from "./qdrant-search-types";
import { record, validateId, validateVector } from "./qdrant-search-helpers";
import type { QdrantSearchQuery, QdrantSearchHit } from "../types";

export function buildSearchQueryRequest(
  query: QdrantSearchQuery,
): Record<string, unknown> {
  if (!Number.isSafeInteger(query.limit) || query.limit <= 0)
    throw new Error("Qdrant query limit must be positive");
  if (query.kind === "dense") validateVector(query.vector);
  if (query.kind === "lexical" && !query.text.trim())
    throw new Error("Qdrant lexical query must not be empty");
  if (query.scoreThreshold != null && !Number.isFinite(query.scoreThreshold))
    throw new Error("Invalid Qdrant score threshold");
  if (
    query.hnswEf != null &&
    (!Number.isSafeInteger(query.hnswEf) || query.hnswEf <= 0)
  )
    throw new Error("Invalid Qdrant HNSW search width");
  return {
    query:
      query.kind === "dense"
        ? query.vector
        : { text: query.text, model: "qdrant/bm25" },
    using: query.kind === "dense" ? QDRANT_DENSE_VECTOR : QDRANT_LEXICAL_VECTOR,
    filter: query.filter,
    limit: query.limit,
    with_payload: ["content_id", "revision", "chunk_type"],
    with_vector: false,
    ...(query.scoreThreshold == null
      ? {}
      : { score_threshold: query.scoreThreshold }),
    ...(query.hnswEf == null ? {} : { params: { hnsw_ef: query.hnswEf } }),
  };
}

export function parseSearchHit(value: unknown): QdrantSearchHit {
  const point = record(value, "query point");
  const payload = record(point.payload, "query payload");
  if (
    typeof point.id !== "string" ||
    typeof point.score !== "number" ||
    !Number.isFinite(point.score) ||
    typeof payload.content_id !== "string" ||
    typeof payload.revision !== "number" ||
    !Number.isSafeInteger(payload.revision)
  ) {
    throw new Error("Invalid Qdrant query point fields");
  }
  validateId(point.id);
  validateId(payload.content_id);
  return {
    id: point.id,
    score: point.score,
    payload: {
      content_id: payload.content_id,
      revision: payload.revision,
      ...(typeof payload.chunk_type === "string"
        ? { chunk_type: payload.chunk_type }
        : {}),
    },
  };
}
