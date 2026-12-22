import {
  mapPdfContentIdDeterministicSync,
  mapUserLibraryIdDeterministicSync,
} from "@app/common/features/page-interactions/id-policy";
import type { PdfContentEntity } from "@app/common/features/page-interactions/types";
import { mapTimestamps } from "@app/common/storage/database-helpers";
import type { Json } from "@app/common/storage/database.types";
import { createHash } from "node:crypto";
import type {
  PdfIngestionInitializeInput,
  PdfInitializedContentEntity,
} from "../services/pdf-ingestion-runner-service";
import type { PdfMetadata, PdfStoredContentEntity } from "../types";
import { pdfMetadataObject } from "./pdf-metadata-normalization";

export const PDF_METADATA_EXTRACTION_PAGE_LIMIT = 2;

export const PDF_METADATA_EXTRACTION_MAX_CHARS = 12000;

export const PDF_GENERATED_ABSTRACT_TARGET_WORDS = 200;

export function mapPdfContentIdDeterministicForWorker({
  fingerprint,
}: {
  fingerprint: string;
}) {
  return mapPdfContentIdDeterministicSync({ fingerprint });
}

export function mapUserLibraryIdDeterministicForWorker({
  userId,
  contentId,
}: {
  userId: string;
  contentId: string;
}) {
  return mapUserLibraryIdDeterministicSync({ userId, contentId });
}

export function getPdfIngestionJobOptions(jobRow: { options?: Json }) {
  return pdfMetadataObject(jobRow?.options);
}

export function getPdfIngestionJobSourceUrl(jobRow: { options?: Json }) {
  const sourceUrl = getPdfIngestionJobOptions(jobRow).source_url;
  if (typeof sourceUrl !== "string" || sourceUrl.trim().length === 0) {
    return null;
  }

  try {
    const parsedUrl = new URL(sourceUrl.trim());
    return parsedUrl.protocol === "http:" || parsedUrl.protocol === "https:"
      ? parsedUrl.toString()
      : null;
  } catch {
    return null;
  }
}

export function normalizePdfSourceFileName(sourceFileName: unknown) {
  const fallback = "source.pdf";
  const trimmed =
    typeof sourceFileName === "string" ? sourceFileName.trim() : "";
  if (!trimmed) {
    return fallback;
  }

  const withoutPath = trimmed.replaceAll("\\", "/").split("/").pop()?.trim();
  if (!withoutPath || withoutPath === "." || withoutPath === "..") {
    return fallback;
  }

  const printable = Array.from(withoutPath)
    .filter((character) => {
      const codePoint = character.codePointAt(0) ?? 0;
      return codePoint >= 32;
    })
    .join("");
  const sanitized = printable.replaceAll(/[^\w .()+,=@[\]{}~-]/g, "_").trim();
  return sanitized || fallback;
}

export function getPdfIngestionSourceFileName(jobRow: {
  options?: Json;
  source_storage_path: string;
}) {
  const options = getPdfIngestionJobOptions(jobRow);
  if (typeof options.source_file_name === "string") {
    return normalizePdfSourceFileName(options.source_file_name);
  }

  return normalizePdfSourceFileName(jobRow.source_storage_path);
}

export function hasPdfMagicBytes(bytes: Uint8Array) {
  return (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}

export function hashPdfBytes(bytes: Uint8Array) {
  return createHash("sha256").update(bytes).digest("hex");
}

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

export function getPdfMetadataRequiredPageCount(totalPages: number) {
  const parsedTotalPages = Number(totalPages);
  if (!Number.isFinite(parsedTotalPages)) {
    return PDF_METADATA_EXTRACTION_PAGE_LIMIT;
  }

  const wholePageCount = Math.floor(parsedTotalPages);
  if (wholePageCount <= 0) {
    return 0;
  }

  return Math.min(PDF_METADATA_EXTRACTION_PAGE_LIMIT, wholePageCount);
}

export function hasCompletedPdfMetadataExtraction(metadata: PdfMetadata) {
  const llmMetadata = metadata?.pdf_llm_metadata;
  return Boolean(
    llmMetadata &&
    typeof llmMetadata === "object" &&
    !Array.isArray(llmMetadata) &&
    typeof llmMetadata.extracted_at === "string" &&
    llmMetadata.extracted_at.trim().length > 0,
  );
}
