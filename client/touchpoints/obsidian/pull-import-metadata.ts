import { getTemplateNestedValue as getNestedValue } from "@/features/obsidian/utils/render-markdown-template";
import {
  flattenLocalizedSummaryText,
  flattenLocalizedTranscriptText,
} from "@app/common/features/core/utils/content/localized-metadata";
import type { ObsidianImportContentType } from "./pull-import-definitions";
import type { ObsidianPullImportRpcItem } from "./pull-import-response";
import { isRecord, type UnknownRecord } from "./pull-import-values";

export function getTemplateMetadata(
  item: ObsidianPullImportRpcItem,
): UnknownRecord {
  return {
    ...item.metadata,
    content_id: item.content_id,
    library_id: item.library_id,
    content_type: item.content_type,
    rule_id: item.rule_id,
    rule_order: item.rule_order,
    import_updated_at: item.updated_at,
  };
}

export function getAnnotationParentContentId(
  item: ObsidianPullImportRpcItem,
): string | null {
  const value =
    getNestedValue(item.metadata, "parent_content_id") ??
    getNestedValue(item.metadata, "target_entity.id");

  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;
}

export function getAnnotationParentUrl(metadata: UnknownRecord): string | null {
  const value =
    metadata.parent_url ??
    getNestedValue(metadata, "target_entity.url") ??
    metadata.url;

  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : null;
}

export function getMediaTranscript(
  contentType: ObsidianImportContentType,
  metadata: UnknownRecord,
): string | null {
  if (
    contentType !== "instagram" &&
    contentType !== "tiktok" &&
    contentType !== "twitter" &&
    contentType !== "youtube" &&
    contentType !== "youtubeShorts" &&
    contentType !== "reddit"
  ) {
    return null;
  }
  if (!Array.isArray(metadata.media)) {
    return null;
  }

  const transcript = metadata.media
    .filter(
      (mediaEntry): mediaEntry is UnknownRecord =>
        isRecord(mediaEntry) && mediaEntry.type === "video",
    )
    .map((mediaEntry) => flattenLocalizedTranscriptText(mediaEntry.transcript))
    .filter((value) => value.length > 0)
    .join("\n\n");

  return transcript.length > 0 ? transcript : null;
}

export function getContentSummary(metadata: UnknownRecord): string | null {
  const directSummary =
    typeof metadata.summary === "string"
      ? metadata.summary.trim()
      : flattenLocalizedSummaryText(metadata.summary);
  if (directSummary.length > 0) {
    return directSummary;
  }
  if (!Array.isArray(metadata.media)) {
    return null;
  }

  const mediaSummary = metadata.media
    .filter(isRecord)
    .map((mediaEntry) => flattenLocalizedSummaryText(mediaEntry.summary))
    .filter((value) => value.length > 0)
    .join("\n\n");

  return mediaSummary.length > 0 ? mediaSummary : null;
}

export function formatTimestampText(rawValue: unknown): string {
  const timestamp =
    typeof rawValue === "number"
      ? rawValue
      : typeof rawValue === "string" && rawValue.trim()
        ? Number(rawValue)
        : Number.NaN;
  const date =
    Number.isFinite(timestamp) && timestamp > 0
      ? new Date(timestamp)
      : typeof rawValue === "string"
        ? new Date(rawValue)
        : null;

  if (date == null || Number.isNaN(date.getTime())) {
    return "";
  }

  return date.toISOString().slice(0, 10);
}
