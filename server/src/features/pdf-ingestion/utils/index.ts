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
import type {
  PdfLlmUsage,
  PdfMetadata,
  PdfStoredContentEntity,
  PdfClaimedPageRow,
} from "../types";
import { pdfMetadataObject } from "./pdf-metadata-normalization";

export const DEFAULT_PDF_SOURCE_STORAGE_BUCKET = "pdf-assets";

export const LEGACY_PDF_SOURCE_STORAGE_BUCKET = "images";

export const DEFAULT_PDF_PAGE_ASSET_STORAGE_BUCKET = "pdf-assets";

export const DEFAULT_PDF_COVER_STORAGE_BUCKET = "images";

export const PDF_PAGE_LANE_ACTIVE_LIMIT = 20;

export const LARGE_PDF_LANE_CHUNK_SIZE = 40;

export const DEFAULT_PAGE_JOB_MAX_ATTEMPTS = 5;

export const DEFAULT_PAGE_JOB_RETRY_BASE_DELAY_MS = 30_000;

export const MAX_PAGE_JOB_RETRY_DELAY_MS = 30 * 60 * 1000;

export const PDF_METADATA_EXTRACTION_PAGE_LIMIT = 2;

export const PDF_METADATA_EXTRACTION_MAX_CHARS = 12000;

export const PDF_GENERATED_ABSTRACT_TARGET_WORDS = 200;

export const MAX_PAGE_JOB_ERROR_MESSAGE_LENGTH = 4000;

export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function emptyPdfLlmUsage() {
  return {
    prompt_tokens: 0,
    completion_tokens: 0,
    total_tokens: 0,
  };
}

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

export function getErrorMessage(error: unknown) {
  if (
    error instanceof Error &&
    error.message.trim().length > 0 &&
    error.message !== "{}"
  ) {
    return error.message;
  }
  if (
    error &&
    typeof error === "object" &&
    "message" in error &&
    typeof error.message === "string" &&
    error.message.trim().length > 0 &&
    error.message !== "{}"
  ) {
    return error.message;
  }
  if (typeof error === "string" && error.trim().length > 0) {
    return error;
  }

  try {
    const serialized = JSON.stringify(error);
    if (serialized && serialized !== "{}") {
      return serialized;
    }
  } catch {
    // Fall through to String(error).
  }

  const fallback = String(error);
  if (fallback && fallback !== "[object Object]") {
    return fallback;
  }

  const constructorName =
    error && typeof error === "object" ? error.constructor?.name : "";
  return constructorName && constructorName !== "Object"
    ? `Unknown ${constructorName} thrown by PDF ingestion runner`
    : "Unknown object thrown by PDF ingestion runner";
}

export function truncateErrorMessage(message: string) {
  if (message.length <= MAX_PAGE_JOB_ERROR_MESSAGE_LENGTH) {
    return message;
  }

  return `${message.slice(0, MAX_PAGE_JOB_ERROR_MESSAGE_LENGTH - 3)}...`;
}

export function normalizeErrorBodyForStorage(body: string) {
  const trimmed = body.trim();
  if (!trimmed) {
    return null;
  }

  try {
    return JSON.stringify(JSON.parse(trimmed));
  } catch {
    return trimmed;
  }
}

export function getPageJobErrorMessage(error: unknown) {
  const message = getErrorMessage(error);
  if (!error || typeof error !== "object") {
    return truncateErrorMessage(message);
  }

  const status =
    "status" in error &&
    typeof error.status === "number" &&
    Number.isFinite(error.status)
      ? error.status
      : null;
  const body =
    "body" in error && typeof error.body === "string"
      ? normalizeErrorBodyForStorage(error.body)
      : null;
  const isProviderApiError =
    ("name" in error && error.name === "OpenRouterApiError") ||
    status != null ||
    body != null;

  if (!isProviderApiError) {
    return truncateErrorMessage(message);
  }

  const statusPrefix = status == null ? "" : ` status=${status}`;
  const bodySuffix = body && body !== message ? ` body=${body}` : "";
  return truncateErrorMessage(
    `OpenRouter API error${statusPrefix}: ${message}${bodySuffix}`,
  );
}

export function normalizeError(error: unknown, context: string = "") {
  if (error instanceof Error) {
    return error;
  }

  const message = getErrorMessage(error);
  const wrappedError = new Error(context ? `${context}: ${message}` : message);
  if (error && typeof error === "object") {
    wrappedError.cause = error;
    for (const key of ["code", "details", "hint"]) {
      if (key in error) {
        Object.assign(wrappedError, { [key]: Reflect.get(error, key) });
      }
    }
  }

  return wrappedError;
}

export function throwIfDatabaseError(error: unknown, context: string) {
  if (error) {
    throw normalizeError(error, context);
  }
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

export function getCanonicalPdfSourceStoragePath({
  contentEntityId,
}: {
  contentEntityId: string;
}) {
  return `${contentEntityId}/${contentEntityId}.pdf`;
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

export function isUniqueConstraintError(error: unknown) {
  if (!error || typeof error !== "object") {
    return false;
  }
  const code =
    "code" in error && typeof error.code === "string" ? error.code : "";
  const message =
    "message" in error && typeof error.message === "string"
      ? error.message
      : "";
  return code === "23505" || message.toLowerCase().includes("duplicate key");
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

export function calculatePageRetryDelayMs(nextAttempt: number) {
  const exponent = Math.max(0, nextAttempt - 1);
  return Math.min(
    MAX_PAGE_JOB_RETRY_DELAY_MS,
    DEFAULT_PAGE_JOB_RETRY_BASE_DELAY_MS * 2 ** exponent,
  );
}

export function splitEvenly(total: number, laneCount: number) {
  const safeTotal = Math.max(0, Math.floor(Number(total) || 0));
  const safeLaneCount = Math.max(1, Math.floor(Number(laneCount) || 1));
  const baseSize = Math.floor(safeTotal / safeLaneCount);
  const remainder = safeTotal % safeLaneCount;

  return Array.from(
    { length: safeLaneCount },
    (_unused, index) => baseSize + (index < remainder ? 1 : 0),
  );
}

export function buildPdfPageProcessingPlan(totalPages: number) {
  const safeTotalPages = Math.max(0, Math.floor(Number(totalPages) || 0));

  if (safeTotalPages <= PDF_PAGE_LANE_ACTIVE_LIMIT) {
    return {
      strategy: "single-lane",
      totalPages: safeTotalPages,
      lanes: [
        {
          laneIndex: 0,
          initialClaimSize: safeTotalPages,
          activeConcurrency: Math.max(1, safeTotalPages),
          refillClaimSize: 0,
          refillFromDatabase: false,
        },
      ],
    };
  }

  if (safeTotalPages <= 40) {
    return {
      strategy: "split-lanes",
      totalPages: safeTotalPages,
      lanes: splitEvenly(safeTotalPages, 2).map((claimSize, laneIndex) => ({
        laneIndex,
        initialClaimSize: claimSize,
        activeConcurrency: Math.max(1, claimSize),
        refillClaimSize: 0,
        refillFromDatabase: false,
      })),
    };
  }

  if (safeTotalPages <= 80) {
    return {
      strategy: "cached-split-lanes",
      totalPages: safeTotalPages,
      lanes: splitEvenly(safeTotalPages, 2).map((claimSize, laneIndex) => ({
        laneIndex,
        initialClaimSize: claimSize,
        activeConcurrency: Math.min(PDF_PAGE_LANE_ACTIVE_LIMIT, claimSize),
        refillClaimSize: 0,
        refillFromDatabase: false,
      })),
    };
  }

  return {
    strategy: "chunked-lanes",
    totalPages: safeTotalPages,
    lanes: Array.from({ length: 2 }, (_unused, laneIndex) => ({
      laneIndex,
      initialClaimSize: LARGE_PDF_LANE_CHUNK_SIZE,
      activeConcurrency: PDF_PAGE_LANE_ACTIVE_LIMIT,
      refillClaimSize: LARGE_PDF_LANE_CHUNK_SIZE,
      refillFromDatabase: true,
    })),
  };
}

export function addPdfUsage(
  left: unknown = {},
  right: unknown = {},
): PdfLlmUsage {
  const leftUsage = pdfMetadataObject(left);
  const rightUsage = pdfMetadataObject(right);
  return {
    prompt_tokens:
      Number(leftUsage.prompt_tokens ?? 0) +
      Number(rightUsage.prompt_tokens ?? 0),
    completion_tokens:
      Number(leftUsage.completion_tokens ?? 0) +
      Number(rightUsage.completion_tokens ?? 0),
    total_tokens:
      Number(leftUsage.total_tokens ?? 0) +
      Number(rightUsage.total_tokens ?? 0),
  };
}

export function addUsageToMap(
  usageByJobId: Map<string, PdfLlmUsage>,
  jobId: string,
  usage: PdfLlmUsage,
) {
  usageByJobId.set(jobId, addPdfUsage(usageByJobId.get(jobId), usage));
}

export function normalizeClaimedPageRow(row: PdfClaimedPageRow) {
  const contentEntityId =
    getCanonicalPdfContentEntityIdFromSourcePath(row.source_storage_path) ??
    row.content_entity_id;

  return {
    ...row,
    id: row.ingestion_job_id,
    content_entity_id: contentEntityId,
    model: row.model,
    transcription_prompt: row.transcription_prompt,
    source_storage_path: row.source_storage_path,
    include_extracted_images: row.include_extracted_images,
  };
}

export function getCanonicalPdfContentEntityIdFromSourcePath(
  sourceStoragePath: string,
) {
  if (typeof sourceStoragePath !== "string") {
    return null;
  }

  const [firstSegment] = sourceStoragePath.split("/");
  if (!firstSegment || firstSegment === "pending") {
    return null;
  }

  return UUID_PATTERN.test(firstSegment) ? firstSegment : null;
}
