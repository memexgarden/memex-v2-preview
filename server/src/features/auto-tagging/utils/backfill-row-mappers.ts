import type { AutoTaggingBackfillQueueItem } from "@app/common/features/auto-tagging/types";
import type { AutoTaggingBackfillRow } from "../storage/types";
import { pickContentTitle, toRecord } from "./auto-tagging-storage-helpers";

export function getPayloadRuleId(payload: unknown): string | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return null;
  }
  const ruleId = (payload as Record<string, unknown>).rule_id;
  return typeof ruleId === "string" && ruleId.trim().length > 0
    ? ruleId.trim()
    : null;
}

export function toQueueOverallStatus(
  status: string,
): AutoTaggingBackfillQueueItem["overallStatus"] {
  if (
    status === "queued" ||
    status === "running" ||
    status === "completed" ||
    status === "failed"
  ) {
    return status;
  }
  return "queued";
}

export function toQueueStageStatus(
  status: string,
): AutoTaggingBackfillQueueItem["autoTaggingStatus"] {
  if (
    status === "pending" ||
    status === "running" ||
    status === "completed" ||
    status === "failed" ||
    status === "skipped"
  ) {
    return status;
  }
  return "pending";
}

/** Saved library rows with their content, without rows of deleted content. */
export function mapSavedBackfillRows(
  rows: unknown[],
): AutoTaggingBackfillRow[] {
  return rows.flatMap((row) => {
    const record = row as {
      id?: unknown;
      content_id?: unknown;
      content_entities?: unknown;
    };
    const entity = Array.isArray(record.content_entities)
      ? record.content_entities[0]
      : record.content_entities;
    if (!entity || typeof entity !== "object") {
      return [];
    }
    const entityRecord = entity as {
      id?: unknown;
      type?: unknown;
      metadata?: unknown;
    };
    const userLibraryId = record.id;
    const contentEntityId = record.content_id ?? entityRecord.id;
    const contentType = entityRecord.type;
    if (
      typeof userLibraryId !== "string" ||
      typeof contentEntityId !== "string" ||
      typeof contentType !== "string"
    ) {
      return [];
    }

    const metadata = toRecord(entityRecord.metadata);
    return [
      {
        userLibraryId,
        contentEntityId,
        contentType,
        contentTitle: pickContentTitle({
          metadata,
          contentType,
        }),
      },
    ];
  });
}
