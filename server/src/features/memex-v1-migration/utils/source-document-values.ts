import type { MemexV1Document } from "./contracts";

export function stringValue(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

export function entityDocuments(
  documents: MemexV1Document[],
): MemexV1Document[] {
  return documents.filter((document) => document.data.collection == null);
}
