import type { ExtractionUnit } from "../types";
import { isObjectRecord } from "./named-entity-indexing-types";

export function serializeUnit(unit: ExtractionUnit): Record<string, unknown> {
  return {
    unitId: unit.unitId,
    text: unit.text,
    searchChunkId: unit.searchChunkId ?? null,
    selectorContentEntityId: unit.selectorContentEntityId ?? null,
    metadata: unit.metadata ?? null,
  };
}

function parseExtractionUnit(value: unknown): ExtractionUnit | null {
  if (
    !isObjectRecord(value) ||
    typeof value.unitId !== "string" ||
    typeof value.text !== "string"
  ) {
    return null;
  }
  return {
    unitId: value.unitId,
    text: value.text,
    searchChunkId:
      typeof value.searchChunkId === "string" ? value.searchChunkId : undefined,
    selectorContentEntityId:
      typeof value.selectorContentEntityId === "string"
        ? value.selectorContentEntityId
        : undefined,
    metadata: isObjectRecord(value.metadata) ? value.metadata : undefined,
  };
}

export function parseBatchUnits(value: unknown): ExtractionUnit[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((item) => {
    const unit = parseExtractionUnit(item);
    return unit ? [unit] : [];
  });
}
