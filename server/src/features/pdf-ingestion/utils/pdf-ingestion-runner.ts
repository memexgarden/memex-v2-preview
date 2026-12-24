import { Effect, Semaphore } from "effect";
import { databaseStep } from "../../core/utils/attempt";
import { stopWithin } from "../../core/utils/stop-within";
import type {
  PdfIngestionCall,
  PdfIngestionJobRow,
  PdfIngestionRunner,
  PdfIngestionRunnerConfig,
  PdfIngestionRunResult,
} from "../types";
import {
  completePdfIngestionJob,
  failPdfIngestion,
} from "./pdf-ingestion-completion";
import { getErrorMessage } from "./pdf-ingestion-errors";
import type { PdfIngestionOperationContext } from "./pdf-ingestion-logic-types";
import { recordPdfIngestionProgress } from "./pdf-job-finalization";
import { initializePdfIngestionJob } from "./pdf-job-initialization";
import { getPdfIngestionJobRequestId } from "./pdf-job-options";
import { processPdfPageBatch } from "./pdf-page-batch";
import { PDF_PAGE_CONCURRENCY } from "./pdf-page-scheduling";

const RECOVERY_WINDOW_MS = 24 * 60 * 60 * 1000;
const PAGE_RETRY_BASE_DELAY_MS = 2_000;
/** The launcher kills the process 15 seconds after it asked for the stop. */
const STOP_LIMIT = "10 seconds";

export function createPdfIngestionRunner(
  deps: PdfIngestionOperationContext,
  { config }: { config: PdfIngestionRunnerConfig },
): PdfIngestionRunner {
  // A PDF takes both kinds of slot again for each batch of pages, and waiting
  // PDFs come first, so a large PDF does not hold back a small one.
  const documentSlots = Semaphore.makeUnsafe(config.documentConcurrency);
  const pageSlots = Semaphore.makeUnsafe(PDF_PAGE_CONCURRENCY);
  const { pageJobMaxAttempts, pageClaimBatchSize } = config;

  const loadJob = (jobId: string) =>
    databaseStep(() => deps.storage.getIngestionJob(jobId));

  const readPages = (
    jobId: string,
  ): Effect.Effect<{ status: string; message?: string }, unknown> =>
    Effect.gen(function* () {
      while (true) {
        const batch = yield* documentSlots.withPermit(
          processPdfPageBatch(deps, {
            jobId,
            pageJobMaxAttempts,
            pageClaimBatchSize,
            pageSlots,
          }),
        );
        const { status, message } = yield* recordPdfIngestionProgress(deps, {
          jobId,
        });
        if (status !== "running") return { status, message };
        if (batch.claimedCount === 0) {
          return yield* Effect.fail(
            new Error("The remaining pages of this PDF cannot be read"),
          );
        }
        if (batch.retryAttempt > 0) {
          yield* Effect.sleep(
            PAGE_RETRY_BASE_DELAY_MS * 2 ** (batch.retryAttempt - 1),
          );
        }
      }
    });

  const ingest = (
    jobId: string,
  ): Effect.Effect<{ status: string; message?: string }, unknown> =>
    Effect.gen(function* () {
      const initialization = yield* documentSlots.withPermit(
        initializePdfIngestionJob(deps, { jobId, pageJobMaxAttempts }),
      );
      if (initialization.status === "failed") return initialization;
      const pages = yield* readPages(jobId);
      if (pages.status !== "pages-done") return pages;
      const job = yield* loadJob(jobId);
      if (!job) return { status: "noop", message: "Job not found" };
      yield* completePdfIngestionJob(deps, job);
      deps.logger.info("[pdf-ingestion-runner] Job completed", {
        jobId,
        totalPages: job.total_pages,
      });
      return { status: "completed" };
    });

  const recordFailure = (jobId: string, error: unknown) =>
    Effect.gen(function* () {
      // Opening the PDF can have changed its entity.
      const job = yield* loadJob(jobId);
      if (job) yield* failPdfIngestion(deps, { job, error });
    });

  const runJob = (
    jobId: string,
  ): Effect.Effect<PdfIngestionRunResult, unknown> =>
    ingest(jobId).pipe(
      Effect.tap((result) =>
        result.status === "failed"
          ? recordFailure(jobId, new Error(result.message))
          : Effect.void,
      ),
      Effect.catch((error) => {
        deps.logger.error("[pdf-ingestion-runner] PDF ingestion failed", {
          jobId,
          error,
        });
        deps.saveContentEntityDeps.services.backendSentry.captureException(
          error,
          { context: "pdf-ingestion-failed", extras: { jobId } },
        );
        return recordFailure(jobId, error).pipe(
          Effect.as({ status: "failed", message: getErrorMessage(error) }),
        );
      }),
      Effect.map((result) => ({ jobId, ...result })),
    );

  const isFinished = (job: PdfIngestionJobRow) =>
    job.status !== "pending" && job.status !== "running";

  return {
    listUnfinishedJobIds: () =>
      Effect.suspend(() => {
        const updatedSince = new Date(
          Date.now() - RECOVERY_WINDOW_MS,
        ).toISOString();
        return databaseStep(() =>
          deps.storage.listUnfinishedIngestionJobs(updatedSince),
        );
      }).pipe(Effect.map((jobs) => jobs.map(({ id }) => id))),

    run({
      jobId,
      recovery,
    }: PdfIngestionCall): Effect.Effect<PdfIngestionRunResult, unknown> {
      const work = Effect.gen(function* () {
        const job = yield* loadJob(jobId);
        if (!job || isFinished(job)) {
          return {
            jobId,
            status: "noop",
            message: job ? `Job is already ${job.status}` : "Job not found",
          };
        }
        const requestId = getPdfIngestionJobRequestId(job);
        // The recovery of unfinished saves leaves a save alone while its PDF
        // is read.
        return yield* requestId
          ? deps.workOwnership.hold(
              `content-processing:${requestId}`,
              runJob(jobId),
            )
          : runJob(jobId);
      }).pipe((job) =>
        stopWithin(job, {
          limit: STOP_LIMIT,
          onLimit: () =>
            deps.logger.warn(
              "[pdf-ingestion-runner] stopped before the job was stored",
              { jobId },
            ),
        }),
      );
      const key = `pdf-ingestion:${jobId}`;
      return Effect.gen(function* () {
        if (!recovery) return yield* deps.workOwnership.hold(key, work);
        const owned = yield* deps.workOwnership.runIfFree(key, work);
        return owned.acquired
          ? owned.result
          : { jobId, status: "noop", message: "Another process runs this job" };
      });
    },
  };
}
