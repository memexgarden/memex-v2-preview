import type { PdfContentEntity } from "@app/common/features/page-interactions/types";
import { mapTimestamps } from "@app/common/storage/database-helpers";
import type {
  PdfIngestionInitializeInput,
  PdfInitializedContentEntity,
} from "../services/pdf-ingestion-runner-service";
import type { PdfMetadata, PdfStoredContentEntity } from "../types";
import { pdfMetadataObject } from "./pdf-metadata-normalization";

export function mergeSourceUrls(left: unknown, right: unknown) {
  return [
    ...new Set(
      [
        ...(Array.isArray(left) ? left : []),
        ...(Array.isArray(right) ? right : []),
      ]
        .map((url) => (typeof url === "string" ? url.trim() : ""))
        .filter(Boolean),
    ),
  ];
}

export function contentEntityRowToPdfEntity(
  row: PdfStoredContentEntity,
): PdfInitializedContentEntity {
  const metadata = pdfMetadataObject(row.metadata) as Partial<PdfContentEntity>;
  return {
    ...metadata,
    status: row.lifecycle_status ?? undefined,
    id: row.id,
    contentEntityId: row.id,
    type: "pdf",
    external_id: row.external_id ?? undefined,
    user_id: row.user_id ?? undefined,
    ...mapTimestamps(row),
  };
}

export function stripContentEntityColumns(
  metadata: Partial<PdfContentEntity> | undefined,
) {
  const stripped: Record<string, unknown> = { ...(metadata ?? {}) };
  for (const key of [
    "id",
    "contentEntityId",
    "type",
    "external_id",
    "user_id",
    "created_at",
    "updated_at",
    "tag_ids",
    "reference_content_ids",
    "full_text",
    "status",
    "lifecycle_status",
  ]) {
    delete stripped[key];
  }
  return stripped as PdfMetadata;
}

export function resolveInitializeSourceUrl(
  payload: PdfIngestionInitializeInput,
) {
  const rawUrl =
    typeof payload?.sourceUrl === "string"
      ? payload.sourceUrl.trim()
      : typeof payload?.metadata?.url === "string"
        ? payload.metadata.url.trim()
        : "";
  if (!rawUrl) {
    return null;
  }

  const parsedUrl = new URL(rawUrl);
  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    return null;
  }
  return parsedUrl.toString();
}

export function getSourceUrlsForInitialize({
  payload,
  sourceUrl,
}: {
  payload: PdfIngestionInitializeInput;
  sourceUrl?: string | null;
}) {
  return [
    ...new Set(
      [
        ...(Array.isArray(payload?.metadata?.source_urls)
          ? payload.metadata.source_urls
          : []),
        sourceUrl,
      ]
        .map((url) => (typeof url === "string" ? url.trim() : ""))
        .filter(Boolean),
    ),
  ];
}
