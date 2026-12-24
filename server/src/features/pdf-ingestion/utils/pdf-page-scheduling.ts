import type { PdfClaimedPageRow } from "../types";
import { getPageJobErrorMessage } from "./pdf-ingestion-errors";
import { getCanonicalPdfContentEntityIdFromSourcePath } from "./pdf-storage-locations";

/** The pages that one worker process reads at the same time, over all PDFs. */
export const PDF_PAGE_CONCURRENCY = 20;

export const DEFAULT_PAGE_JOB_MAX_ATTEMPTS = 5;

export function normalizeClaimedPageRow(row: PdfClaimedPageRow) {
  const contentEntityId =
    getCanonicalPdfContentEntityIdFromSourcePath(row.source_storage_path) ??
    row.content_entity_id;

  return {
    ...row,
    id: row.ingestion_job_id,
    content_entity_id: contentEntityId,
  };
}

/** What a page job stores after one more attempt that did not finish. */
export function createPageAttemptOutcome({
  pageRow,
  error,
  pageJobMaxAttempts,
  retryStatus,
}: {
  pageRow: PdfClaimedPageRow;
  error: unknown;
  pageJobMaxAttempts: number;
  retryStatus: "pending" | "running";
}) {
  const attempts = (pageRow.attempts ?? 0) + 1;
  const failed =
    attempts >= Math.max(1, pageRow.max_attempts ?? pageJobMaxAttempts);
  return {
    page_job_id: pageRow.page_job_id,
    status: failed ? "failed" : retryStatus,
    attempts,
    last_error: getPageJobErrorMessage(error),
    next_retry_at: null,
    finished_at: failed ? new Date().toISOString() : null,
  };
}
