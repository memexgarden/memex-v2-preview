import { optionalRecord, record } from "./qdrant-search-helpers";
import {
  QDRANT_DENSE_VECTOR,
  QDRANT_DENSE_DIMENSIONS,
} from "./qdrant-search-types";

function points(result: unknown) {
  if (!Array.isArray(result))
    throw new Error("Invalid Qdrant point retrieval response");
  return result.map((value) => {
    const point = record(value, "retrieved point");
    if (typeof point.id !== "string")
      throw new Error("Invalid Qdrant retrieved point ID");
    return { id: point.id, point };
  });
}

export function readPointIds(result: unknown) {
  return new Set(points(result).map(({ id }) => id));
}

export function readEmbeddingVectors(
  result: unknown,
  params: { contentId: string; revision: number },
) {
  const vectors = new Map<string, number[]>();
  const seen = new Set<string>();
  for (const { id, point } of points(result)) {
    if (seen.has(id)) {
      vectors.delete(id);
      continue;
    }
    seen.add(id);
    const payload = optionalRecord(point.payload);
    const dense = optionalRecord(point.vector)?.[QDRANT_DENSE_VECTOR];
    if (
      payload?.content_id === params.contentId &&
      payload.revision === params.revision &&
      Array.isArray(dense) &&
      dense.length === QDRANT_DENSE_DIMENSIONS &&
      dense.every(Number.isFinite) &&
      dense.some((value) => value !== 0)
    )
      vectors.set(id, dense.map(Math.fround));
  }
  return vectors;
}
