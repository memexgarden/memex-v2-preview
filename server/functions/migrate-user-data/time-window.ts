// Timestamps of Firestore documents and the time window of a migration run.
import type { MigrationState } from "./types.ts";

export function toIso(value: unknown, fallback?: string): string {
  if (typeof value === "number" && Number.isFinite(value)) {
    return new Date(value).toISOString();
  }
  if (typeof value === "string") {
    const asNumber = Number(value);
    if (
      !Number.isNaN(asNumber) &&
      Number.isFinite(asNumber) &&
      value.trim() !== ""
    ) {
      return new Date(asNumber).toISOString();
    }
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) {
      return new Date(parsed).toISOString();
    }
  }
  if (fallback) {
    const parsed = Date.parse(fallback);
    if (!Number.isNaN(parsed)) {
      return new Date(parsed).toISOString();
    }
  }
  return new Date().toISOString();
}

export function toEpochMs(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === "string" && value.trim() !== "") {
    const asNumber = Number(value);
    if (!Number.isNaN(asNumber) && Number.isFinite(asNumber)) {
      return asNumber;
    }
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed)) {
      return parsed;
    }
  }
  return null;
}

export function parseIsoBoundary(
  value: unknown,
  fieldName: string,
): string | undefined {
  if (typeof value !== "string" || value.trim() === "") {
    return undefined;
  }
  return parseIsoTimestamp(value, fieldName);
}

export function parseIsoTimestamp(value: string, fieldName: string): string {
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    throw new Error(`${fieldName} must be a valid ISO timestamp`);
  }
  return new Date(parsed).toISOString();
}

function getDocTimestampMs(doc: {
  data: Record<string, unknown>;
  updateTime?: string;
  createTime?: string;
}): number {
  const fromPayloadUpdated = toEpochMs(
    doc.data.updatedAt ?? doc.data.updated_at,
  );
  if (fromPayloadUpdated != null) {
    return fromPayloadUpdated;
  }
  const fromPayloadCreated = toEpochMs(
    doc.data.createdAt ?? doc.data.created_at,
  );
  if (fromPayloadCreated != null) {
    return fromPayloadCreated;
  }
  const fromFirestoreUpdate = toEpochMs(doc.updateTime);
  if (fromFirestoreUpdate != null) {
    return fromFirestoreUpdate;
  }
  const fromFirestoreCreate = toEpochMs(doc.createTime);
  if (fromFirestoreCreate != null) {
    return fromFirestoreCreate;
  }
  return Date.now();
}

export function shouldIncludeDocByWindow(
  state: MigrationState,
  doc: {
    data: Record<string, unknown>;
    updateTime?: string;
    createTime?: string;
  },
): boolean {
  const ts = getDocTimestampMs(doc);
  const cutoffMs = state.cutoffAt ? Date.parse(state.cutoffAt) : null;
  const sinceMs = state.since ? Date.parse(state.since) : null;

  if (state.mode === "delta") {
    if (sinceMs != null && !Number.isNaN(sinceMs) && ts <= sinceMs) {
      return false;
    }
    if (cutoffMs != null && !Number.isNaN(cutoffMs) && ts > cutoffMs) {
      return false;
    }
    return true;
  }

  if (cutoffMs != null && !Number.isNaN(cutoffMs) && ts > cutoffMs) {
    return false;
  }
  return true;
}

export function shouldIncludeByTimestampMs(
  state: MigrationState,
  timestampMs: number | null,
): boolean {
  if (timestampMs == null || Number.isNaN(timestampMs)) {
    return true;
  }
  const cutoffMs = state.cutoffAt ? Date.parse(state.cutoffAt) : null;
  const sinceMs = state.since ? Date.parse(state.since) : null;

  if (state.mode === "delta") {
    if (sinceMs != null && !Number.isNaN(sinceMs) && timestampMs <= sinceMs) {
      return false;
    }
    if (cutoffMs != null && !Number.isNaN(cutoffMs) && timestampMs > cutoffMs) {
      return false;
    }
    return true;
  }

  if (cutoffMs != null && !Number.isNaN(cutoffMs) && timestampMs > cutoffMs) {
    return false;
  }
  return true;
}
