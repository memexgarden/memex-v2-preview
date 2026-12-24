import { Effect, Result, type Semaphore } from "effect";
import type {
  PdfFailedPageUpdate,
  PdfOpenedJobDocument,
  PdfPageBatchResult,
  PdfPageJobRow,
} from "../types";
import { attempt, DATABASE_RETRY } from "./pdf-effect";
import type { PdfIngestionOperationContext } from "./pdf-ingestion-logic-types";
import { addPdfUsage, emptyPdfLlmUsage } from "./pdf-llm-usage";
import {
  createPageAttemptOutcome,
  normalizeClaimedPageRow,
  PDF_PAGE_CONCURRENCY,
} from "./pdf-page-scheduling";
import { processSinglePdfPage } from "./pdf-page-transcription";
import { openPdfIngestionJobDocument } from "./pdf-source-opening";
import {
  DEFAULT_PDF_VISION_MODEL,
  DEFAULT_PDF_VISION_PROMPT,
} from "./pdf-vision-model";

type PdfPageBatchDeps = Pick<
  PdfIngestionOperationContext,
  | "storage"
  | "logger"
  | "pdfDocumentRenderer"
  | "safeOutboundRequests"
  | "openRouter"
  | "openRouterHeaders"
  | "sourceFetchTimeoutMs"
  | "sourceStorageBucket"
  | "saveContentEntityDeps"
  | "saveContentEntityFn"
>;

type PdfPageBatchInput = {
  jobId: string;
  pageJobMaxAttempts: number;
  pageClaimBatchSize: number;
  /** Shared by all PDFs of the process, so each of them gets its turn. */
  pageSlots: Semaphore.Semaphore;
};

function applyPageOutcomes(
  deps: PdfPageBatchDeps,
  outcomes: {
    completedPageJobIds?: string[];
    failedUpdates?: PdfFailedPageUpdate[];
  },
): Effect.Effect<void, unknown> {
  const { completedPageJobIds = [], failedUpdates = [] } = outcomes;
  if (completedPageJobIds.length === 0 && failedUpdates.length === 0) {
    return Effect.void;
  }
  return attempt(() =>
    deps.storage.applyPageJobOutcomes({
      p_completed_page_job_ids: completedPageJobIds,
      p_failed_updates: failedUpdates,
    }),
  ).pipe(Effect.retry(DATABASE_RETRY));
}

/**
 * A page that a dead process left in `running` spends an attempt. Without this,
 * a page that takes the process down with it would do so at every start.
 */
function countInterruptedAttempts(
  deps: PdfPageBatchDeps,
  rows: PdfPageJobRow[],
  pageJobMaxAttempts: number,
): Effect.Effect<PdfPageJobRow[], unknown> {
  return Effect.gen(function* () {
    const updates = new Map(
      rows
        .filter((row) => row.claimed_from_status === "running")
        .map((row) => [
          row.page_job_id,
          createPageAttemptOutcome({
            pageRow: row,
            error: new Error("The worker stopped while it read this PDF page"),
            pageJobMaxAttempts,
            retryStatus: "running",
          }),
        ]),
    );
    yield* applyPageOutcomes(deps, { failedUpdates: [...updates.values()] });
    return rows.flatMap((row) => {
      const update = updates.get(row.page_job_id);
      if (update?.status === "failed") return [];
      return [update ? { ...row, attempts: update.attempts } : row];
    });
  });
}

/** Reads the next pages of one PDF. The caller must own the PDF's job. */
export function processPdfPageBatch(
  deps: PdfPageBatchDeps,
  {
    jobId,
    pageJobMaxAttempts,
    pageClaimBatchSize,
    pageSlots,
  }: PdfPageBatchInput,
): Effect.Effect<PdfPageBatchResult, unknown> {
  const result: PdfPageBatchResult = {
    claimedCount: 0,
    completedCount: 0,
    failedAttemptCount: 0,
    retryAttempt: 0,
    usage: emptyPdfLlmUsage(),
  };

  const readPages = (rows: PdfPageJobRow[], unfinished: Set<PdfPageJobRow>) =>
    Effect.acquireUseRelease(
      Effect.try({
        try: () => deps.pdfDocumentRenderer.createSession(),
        catch: (error) => error,
      }),
      (rendererSession) =>
        Effect.gen(function* () {
          let document: Promise<PdfOpenedJobDocument> | undefined;
          const openDocument = (jobRow: PdfPageJobRow) =>
            (document ??= openPdfIngestionJobDocument(deps, {
              jobRow,
              rendererSession,
            }));

          const readPage = (pageRow: PdfPageJobRow) =>
            pageSlots.withPermit(
              Effect.gen(function* () {
                const read = yield* Effect.result(
                  attempt(async () => {
                    const { renderer } = await openDocument(pageRow);
                    return processSinglePdfPage(deps, {
                      renderer,
                      model: pageRow.model?.trim() || DEFAULT_PDF_VISION_MODEL,
                      basePrompt:
                        pageRow.transcription_prompt?.trim() ||
                        DEFAULT_PDF_VISION_PROMPT,
                      reasoning: false,
                      includeExtractedImages: pageRow.include_extracted_images,
                      contentEntityId: pageRow.content_entity_id,
                      pageNumber: pageRow.page_number,
                      jobId: pageRow.ingestion_job_id,
                    });
                  }),
                );
                if (Result.isSuccess(read)) {
                  result.usage = addPdfUsage(result.usage, read.success);
                  result.completedCount += 1;
                  yield* applyPageOutcomes(deps, {
                    completedPageJobIds: [pageRow.page_job_id],
                  });
                } else {
                  const update = createPageAttemptOutcome({
                    pageRow,
                    error: read.failure,
                    pageJobMaxAttempts,
                    retryStatus: "pending",
                  });
                  deps.logger.warn(
                    "[pdf-ingestion-runner] PDF page attempt failed",
                    {
                      jobId,
                      pageNumber: pageRow.page_number,
                      attempts: update.attempts,
                      error: read.failure,
                    },
                  );
                  result.failedAttemptCount += 1;
                  result.retryAttempt = Math.max(
                    result.retryAttempt,
                    update.attempts,
                  );
                  yield* applyPageOutcomes(deps, { failedUpdates: [update] });
                }
                unfinished.delete(pageRow);
              }),
            );

          // A lost outcome write must not close the document while another page
          // still renders, so all pages settle before the first error counts.
          const settled = yield* Effect.forEach(
            rows,
            (row) => Effect.result(readPage(row)),
            { concurrency: PDF_PAGE_CONCURRENCY },
          );
          const opened = yield* Effect.result(attempt(async () => document));
          if (Result.isSuccess(opened) && opened.success) {
            const { renderer } = opened.success;
            yield* attempt(() => renderer.destroy()).pipe(
              Effect.catch((error) =>
                Effect.sync(() => {
                  deps.logger.warn(
                    "[pdf-ingestion-runner] PDF document cleanup failed; renderer process terminated",
                    { error },
                  );
                }),
              ),
            );
          }
          const lost = settled.find(Result.isFailure);
          if (lost) return yield* Effect.fail(lost.failure);
        }),
      (rendererSession) => attempt(() => rendererSession.destroy()),
    );

  return Effect.acquireUseRelease(
    attempt(() =>
      deps.storage.claimPageJobs({
        p_limit: Math.max(1, pageClaimBatchSize),
        // This run owns the job, so a page in `running` has no live reader.
        p_stale_after: "0 seconds",
        p_ingestion_job_id: jobId,
      }),
    ).pipe(
      Effect.map((claimed) => {
        const rows = claimed.map(normalizeClaimedPageRow);
        return { rows, unfinished: new Set<PdfPageJobRow>() };
      }),
    ),
    ({ rows, unfinished }) =>
      Effect.gen(function* () {
        result.claimedCount = rows.length;
        const readable = yield* countInterruptedAttempts(
          deps,
          rows,
          pageJobMaxAttempts,
        );
        for (const row of readable) unfinished.add(row);
        if (readable.length > 0) yield* readPages(readable, unfinished);
        deps.logger.info("[pdf-ingestion-runner] Page batch summary", {
          jobId,
          claimed: result.claimedCount,
          completed: result.completedCount,
          failedAttempts: result.failedAttemptCount,
        });
        return result;
      }),
    // An orderly stop costs the pages no attempt.
    ({ unfinished }) =>
      applyPageOutcomes(deps, {
        failedUpdates: [...unfinished].map((row) => ({
          page_job_id: row.page_job_id,
          status: "pending",
          attempts: row.attempts,
          last_error: null,
          next_retry_at: null,
          finished_at: null,
        })),
      }),
  );
}
