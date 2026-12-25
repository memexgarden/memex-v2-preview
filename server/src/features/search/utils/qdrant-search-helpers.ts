import { QDRANT_DENSE_DIMENSIONS } from "./qdrant-search-types";
import type { QdrantPayload, QdrantPoint } from "../types";

export function record(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value == null || Array.isArray(value)) {
    throw new Error(`Invalid Qdrant ${label}`);
  }
  return value as Record<string, unknown>;
}

export function optionalRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value == null || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

export function validateVector(vector: number[]): void {
  if (
    vector.length !== QDRANT_DENSE_DIMENSIONS ||
    !vector.every(Number.isFinite) ||
    !vector.some((value) => value !== 0)
  ) {
    throw new Error(
      `Qdrant dense vectors must contain ${QDRANT_DENSE_DIMENSIONS} finite values and have nonzero magnitude`,
    );
  }
}

export function validateId(id: string): void {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
  ) {
    throw new Error("Qdrant point and content IDs must be UUIDs");
  }
}

export function validateUserIds(userIds: unknown): string[] {
  if (!Array.isArray(userIds)) {
    throw new Error("Qdrant user_ids must be an array of UUIDs");
  }
  for (const userId of userIds) {
    if (typeof userId !== "string") {
      throw new Error("Qdrant user_ids must contain only UUID strings");
    }
    validateId(userId);
  }
  return [...new Set(userIds)].sort();
}

export function validatePoints(points: QdrantPoint[]): void {
  for (const point of points) {
    validateId(point.id);
    validateId(point.payload.content_id);
    if (
      !Number.isSafeInteger(point.payload.revision) ||
      point.payload.revision < 0
    ) {
      throw new Error(
        "Qdrant point revision must be a nonnegative safe integer",
      );
    }
    if (
      point.payload.chunk_type != null &&
      typeof point.payload.chunk_type !== "string"
    ) {
      throw new Error("Invalid Qdrant chunk type");
    }
    if (point.payload.user_ids != null) {
      validateUserIds(point.payload.user_ids);
    }
    if (point.dense != null) validateVector(point.dense);
    if (!point.text.trim())
      throw new Error("Qdrant lexical input must not be empty");
  }
}

export function readSeedPointId(scrolled: unknown): string | undefined {
  const seed = record(scrolled, "warm-up scroll");
  if (!Array.isArray(seed.points))
    throw new Error("Invalid Qdrant warm-up points");
  if (!seed.points.length) return undefined;
  const { id } = record(seed.points[0], "warm-up point");
  if (typeof id !== "string")
    throw new Error("Invalid Qdrant warm-up point ID");
  validateId(id);
  return id;
}

/** Refuses a field that does not belong in the search index. */
export function normalizePayload(
  payload: Partial<QdrantPayload>,
): Partial<QdrantPayload> {
  if (
    Object.keys(payload).some(
      (key) =>
        !["content_id", "revision", "chunk_type", "user_ids"].includes(key),
    )
  ) {
    throw new Error("Qdrant payload must not contain relational metadata");
  }
  const normalizedPayload: Partial<QdrantPayload> = { ...payload };
  if (payload.content_id !== undefined) {
    validateId(payload.content_id);
  }
  if (
    payload.revision !== undefined &&
    (!Number.isSafeInteger(payload.revision) || payload.revision < 0)
  ) {
    throw new Error("Qdrant point revision must be a nonnegative safe integer");
  }
  if (
    payload.chunk_type !== undefined &&
    typeof payload.chunk_type !== "string"
  ) {
    throw new Error("Invalid Qdrant chunk type");
  }
  if (payload.user_ids !== undefined) {
    normalizedPayload.user_ids = validateUserIds(payload.user_ids);
  }
  return normalizedPayload;
}
