import type { SearchResultEntity } from "../../search-container/logic";

const PDF_STATUS_VALUES = new Set([
  "pending",
  "queued",
  "running",
  "completed",
  "failed",
  "indexing-started",
  "indexing-done",
]);
export type PdfIngestionStatus =
  | "pending"
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "indexing-started"
  | "indexing-done";
export const getPdfIngestionStatus = (
  entity: SearchResultEntity,
): PdfIngestionStatus | undefined => {
  if (entity.type !== "pdf") {
    return undefined;
  }
  const status = (
    entity as SearchResultEntity & {
      status?: unknown;
    }
  ).status;
  if (typeof status !== "string") {
    return undefined;
  }
  return PDF_STATUS_VALUES.has(status)
    ? (status as PdfIngestionStatus)
    : undefined;
};
export const isPdfIndexingStatusInProgress = (
  status: PdfIngestionStatus | undefined,
): boolean =>
  status != null &&
  status !== "completed" &&
  status !== "indexing-done" &&
  status !== "failed";
