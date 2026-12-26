import type { Json } from "@app/common/features/core/database/database.types";
import { pdfMetadataObject } from "./pdf-metadata-normalization";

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

function normalizePdfSourceFileName(sourceFileName: unknown) {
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

/**
 * The upload that a save gives to its job. The job is stored before the upload
 * moves to the source path of the job.
 */
export type PdfJobUpload = { bucket: string; storagePath: string };

export function getPdfIngestionJobUpload(jobRow: {
  options?: Json;
}): PdfJobUpload | null {
  const upload = pdfMetadataObject(
    getPdfIngestionJobOptions(jobRow).source_upload,
  );
  const { bucket, storage_path: storagePath } = upload;
  return typeof bucket === "string" && typeof storagePath === "string"
    ? { bucket, storagePath }
    : null;
}

/** The processing request of the save that started the job. */
export function getPdfIngestionJobRequestId(jobRow: { options?: Json }) {
  const requestId = getPdfIngestionJobOptions(jobRow).processing_request_id;
  return typeof requestId === "string" && requestId ? requestId : undefined;
}

/** The failure of a job that a start began to end. */
export function getPdfIngestionJobEndMessage(jobRow: { options?: Json }) {
  const message = getPdfIngestionJobOptions(jobRow).end_message;
  return typeof message === "string" ? message : undefined;
}

/** The process that works on the job holds this key. */
export const getPdfIngestionJobOwnershipKey = (jobId: string) =>
  `pdf-ingestion:${jobId}`;

export function isPdfIngestionJobFinished({ status }: { status: string }) {
  return status !== "pending" && status !== "running";
}
