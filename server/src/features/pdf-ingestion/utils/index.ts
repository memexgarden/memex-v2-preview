import { createHash } from "node:crypto";
import { normalizePdfPublishedAt } from "@app/common/features/page-interactions/utils/normalize-pdf-published-at";
import {
  mapPdfContentIdDeterministicSync,
  mapUserLibraryIdDeterministicSync,
} from "@app/common/features/page-interactions/id-policy";
import type { Json } from "@app/common/storage/database.types";
import type { PdfContentEntity } from "@app/common/features/page-interactions/types";
import { mapTimestamps } from "@app/common/storage/database-helpers";
import type {
  PdfIngestionInitializeInput,
  PdfInitializedContentEntity,
} from "../services/pdf-ingestion-runner-service";
import type {
  PdfLlmUsage,
  PdfFileMetadata,
  PdfMetadata,
  PdfStoredContentEntity,
  PdfClaimedPageRow,
} from "../types";

export const DEFAULT_PDF_VISION_MODEL = "qwen/qwen3.5-flash-02-23";

export const DEFAULT_PDF_VISION_MODEL_FALLBACK = "qwen/qwen3.6-35b-a3b";

export const DEFAULT_PDF_VISION_PROMPT = [
  "Transcribe this PDF page verbatim in markdown. Preserve equations, tables, and structure.",
  "For each non-text visual element such as a figure, diagram, chart, photo, or extracted raster image, insert a standalone image marker block exactly where the visual appears in reading order.",
  "Treat clearly separated panels, subfigures, side-by-side plots, or multiple charts inside one figure as separate visual elements with separate marker blocks, even when they share one caption. Do not merge distinct graphs into one marker just because they appear next to each other.",
  "For chart and graph markers, include the visible title, axis labels, units, legend entries, plotted series or distribution shape, and important numeric annotations when readable.",
  "Use this exact marker format, with the index starting at 1 for this page and increasing by 1 for each visual element:",
  '<memex_pdf_image index="1" type="figure|diagram|chart|photo|table|other" source_ref="none">',
  "Concise textual representation of the visual, including any visible labels, legends, axes, and important text.",
  "</memex_pdf_image>",
  'Replace the sample index and type with the correct values. If an extracted image reference ID is provided for the visual, replace source_ref with that exact [ImageRef:<id>] including the square brackets and prefix; otherwise keep source_ref="none". Do not use markdown image syntax. If a page has no visual elements, do not include any image marker blocks.',
].join("\n");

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

export function createPdfOpenRouterChatModelConfig(model: string) {
  const primary = String(model ?? "").trim();
  return {
    primary,
    fallback:
      primary === DEFAULT_PDF_VISION_MODEL
        ? DEFAULT_PDF_VISION_MODEL_FALLBACK
        : primary,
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

export function extractPageMarkdown(content: string) {
  const trimmed = (content ?? "").trim();
  return trimmed.length > 0 ? trimmed : "_Empty model response._";
}

export function normalizeOpenRouterMessageContent(content: unknown) {
  if (typeof content === "string") {
    return content;
  }
  if (!Array.isArray(content)) {
    return "";
  }
  return content
    .map((entry) => {
      if (!entry || typeof entry !== "object") {
        return "";
      }
      if (
        "type" in entry &&
        entry.type === "text" &&
        "text" in entry &&
        typeof entry.text === "string"
      ) {
        return entry.text;
      }
      return "";
    })
    .join("\n")
    .trim();
}

export function normalizeMetadataString(
  value: unknown,
  maxLength: number = 4000,
) {
  if (typeof value !== "string") {
    return null;
  }

  const normalized = value.replace(/\s+/g, " ").trim();
  if (!normalized) {
    return null;
  }

  return normalized.slice(0, maxLength);
}

export function normalizeConfidence(value: unknown) {
  return value === "high" || value === "medium" || value === "low"
    ? value
    : "low";
}

export function normalizeAbstractSource(value: unknown) {
  return value === "explicit" || value === "generated" ? value : null;
}

export function normalizeAuthors(value: unknown) {
  if (!Array.isArray(value)) {
    return [];
  }

  return [
    ...new Set(
      value
        .map((author) => normalizeMetadataString(author, 200))
        .filter((author) => author && author.length > 0),
    ),
  ].slice(0, 30);
}

export function normalizePublicationDate(value: unknown) {
  const normalized = normalizeMetadataString(value, 200);
  if (!normalized) {
    return null;
  }

  return normalizePdfPublishedAt(normalized) ? normalized : null;
}

export function splitPdfAuthorMetadata(author: unknown) {
  const normalizedAuthor = normalizeMetadataString(author, 1000);
  if (!normalizedAuthor) {
    return [];
  }

  return normalizeAuthors(
    normalizedAuthor.split(/\s*(?:,|;|\band\b)\s*/i).map((item) => item.trim()),
  );
}

export function extractPdfFileMetadataPatch({
  fileMetadata,
  totalPages,
}: {
  fileMetadata: PdfFileMetadata;
  totalPages: number;
}) {
  try {
    const getMetadataString = (key: string) => {
      const value = fileMetadata[key as keyof PdfFileMetadata];
      return normalizeMetadataString(value);
    };
    const pdfFileMetadata = Object.fromEntries(
      Object.entries({
        Title: getMetadataString("Title"),
        Author: getMetadataString("Author"),
        Subject: getMetadataString("Subject"),
        Keywords: getMetadataString("Keywords"),
        Creator: getMetadataString("Creator"),
        Producer: getMetadataString("Producer"),
        CreationDate: getMetadataString("CreationDate"),
        ModDate: getMetadataString("ModDate"),
      }).filter(([, value]) => value != null),
    );
    const title = normalizeMetadataString(pdfFileMetadata.Title, 500);
    const authors = splitPdfAuthorMetadata(pdfFileMetadata.Author);
    const keywords = normalizeMetadataString(pdfFileMetadata.Keywords, 1000);
    const date = normalizeMetadataString(
      pdfFileMetadata.CreationDate ?? pdfFileMetadata.ModDate,
      200,
    );

    return {
      page_count: totalPages,
      pdf_file_metadata: pdfFileMetadata,
      ...(title && !looksLikeGenericPdfTitle(title) ? { title } : {}),
      ...(authors.length > 0 ? { authors } : {}),
      ...(keywords ? { keywords } : {}),
      ...(date ? { published_at: normalizePdfPublishedAt(date) } : {}),
    };
  } catch {
    return {
      page_count: totalPages,
      pdf_file_metadata: {},
    };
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

export function escapeLooseBackslashesInJsonStrings(jsonText: string) {
  let result = "";
  let inString = false;

  for (let index = 0; index < jsonText.length; index += 1) {
    const char = jsonText[index];

    if (!inString) {
      result += char;
      if (char === '"') {
        inString = true;
      }
      continue;
    }

    if (char === '"') {
      result += char;
      inString = false;
      continue;
    }

    if (char !== "\\") {
      result += char;
      continue;
    }

    const next = jsonText[index + 1];
    if (
      next === '"' ||
      next === "\\" ||
      next === "/" ||
      next === "f" ||
      next === "n" ||
      next === "r" ||
      next === "t"
    ) {
      result += `${char}${next}`;
      index += 1;
      continue;
    }

    if (
      next === "u" &&
      /^[0-9a-fA-F]{4}$/.test(jsonText.slice(index + 2, index + 6))
    ) {
      result += jsonText.slice(index, index + 6);
      index += 5;
      continue;
    }

    result += "\\\\";
  }

  return result;
}

export function parseJsonObjectCandidate(
  candidate: string,
): PdfMetadata | null {
  try {
    const parsed: unknown = JSON.parse(candidate);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as PdfMetadata)
      : null;
  } catch {
    // Retry with loose backslashes escaped, such as the one in \sqrt.
    // This repair runs only if the first JSON parse fails.
  }

  try {
    const parsed: unknown = JSON.parse(
      escapeLooseBackslashesInJsonStrings(candidate),
    );
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as PdfMetadata)
      : null;
  } catch {
    return null;
  }
}

export function extractJsonObject(text: string): PdfMetadata | null {
  const trimmed = (text ?? "").trim();
  if (!trimmed) {
    return null;
  }

  const parsed = parseJsonObjectCandidate(trimmed);
  if (parsed) {
    return parsed;
  }

  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fencedMatch?.[1]) {
    const parsedFence = parseJsonObjectCandidate(fencedMatch[1].trim());
    if (parsedFence) {
      return parsedFence;
    }
  }

  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace < 0 || lastBrace <= firstBrace) {
    return null;
  }

  return parseJsonObjectCandidate(trimmed.slice(firstBrace, lastBrace + 1));
}

export function parsePdfMetadataExtractionResponse(text: string) {
  const parsed = extractJsonObject(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }

  const confidence = pdfMetadataObject(parsed.confidence);
  const title = normalizeMetadataString(parsed.title, 500);
  const authors = normalizeAuthors(parsed.authors);
  const abstract = normalizeMetadataString(parsed.abstract, 3000);
  const abstractSource = normalizeAbstractSource(parsed.abstract_source);
  const date = normalizePublicationDate(parsed.date);

  return {
    title,
    authors,
    date,
    abstract,
    abstract_source: abstract ? (abstractSource ?? "generated") : null,
    confidence: {
      title: normalizeConfidence(confidence.title),
      authors: normalizeConfidence(confidence.authors),
      date: normalizeConfidence(confidence.date),
      abstract: normalizeConfidence(confidence.abstract),
    },
  };
}

export function looksLikeGenericPdfTitle(title: unknown) {
  const normalized = normalizeMetadataString(title, 500);
  if (!normalized) {
    return true;
  }

  const lower = normalized.toLowerCase();
  if (
    lower === "untitled pdf" ||
    lower === "untitled" ||
    lower === "source.pdf" ||
    lower === "full text" ||
    lower === "research article" ||
    lower === "microsoft word"
  ) {
    return true;
  }

  if (/^https?:\/\//i.test(normalized) || /^doi[:\s]/i.test(normalized)) {
    return true;
  }

  if (/^[^\s]+\.pdf$/i.test(normalized)) {
    return true;
  }

  return normalized.length < 4 || normalized.length > 240;
}

export function chooseBestPdfTitle({
  fileTitle,
  llmTitle,
  llmConfidence,
}: {
  fileTitle: string | null;
  llmTitle: string | null;
  llmConfidence: string;
}) {
  const normalizedFileTitle = normalizeMetadataString(fileTitle, 500);
  const normalizedLlmTitle = normalizeMetadataString(llmTitle, 500);
  const llmTitleUsable =
    normalizedLlmTitle &&
    !looksLikeGenericPdfTitle(normalizedLlmTitle) &&
    (llmConfidence === "high" || llmConfidence === "medium");
  const fileTitleUsable =
    normalizedFileTitle && !looksLikeGenericPdfTitle(normalizedFileTitle);

  if (llmTitleUsable) {
    return {
      title: normalizedLlmTitle,
      source: "llm_first_pages",
    };
  }

  if (fileTitleUsable) {
    return {
      title: normalizedFileTitle,
      source: "pdf_file_metadata",
    };
  }

  return {
    title: normalizedLlmTitle || normalizedFileTitle || "Untitled PDF",
    source: normalizedLlmTitle
      ? "llm_first_pages"
      : normalizedFileTitle
        ? "pdf_file_metadata"
        : "fallback",
  };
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

export function pdfMetadataObject(value: unknown): PdfMetadata {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as PdfMetadata)
    : {};
}
