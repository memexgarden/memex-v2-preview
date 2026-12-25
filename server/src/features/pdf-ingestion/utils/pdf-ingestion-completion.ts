import { Effect, Result, Schedule } from "effect";
import { DATABASE_RETRY, databaseStep } from "../../core/utils/attempt";
import type { PdfIngestionJobRow } from "../types";
import { getErrorMessage } from "./pdf-ingestion-errors";
import type { PdfIngestionOperationContext } from "./pdf-ingestion-logic-types";
import { markPdfIngestionJobFailed } from "./pdf-job-initialization";
import {
  getPdfIngestionJobEndMessage,
  getPdfIngestionJobOptions,
  getPdfIngestionJobOwnershipKey,
  getPdfIngestionJobRequestId,
  isPdfIngestionJobFinished,
} from "./pdf-job-options";

const DISPATCH_RETRY = {
  times: 2,
  schedule: Schedule.exponential("1 seconds"),
};

function listProcessingRequests(
  deps: Pick<PdfIngestionOperationContext, "storage">,
  job: PdfIngestionJobRow,
) {
  return databaseStep(() =>
    deps.storage.listProcessingRequests({
      contentEntityId: job.content_entity_id,
      jobRequestId: getPdfIngestionJobRequestId(job),
    }),
  );
}

/** Indexes and tags a PDF of which all pages are read, and completes its job. */
export function completePdfIngestionJob(
  deps: Pick<
    PdfIngestionOperationContext,
    "storage" | "logger" | "pdfIngestion" | "saveContentEntityDeps"
  >,
  job: PdfIngestionJobRow,
): Effect.Effect<void, unknown> {
  const contentEntityId = job.content_entity_id;
  // The mark is only for a job that stops before its tagging ends, so the PDF
  // does not fail when the mark is lost.
  const { indexed_at: indexedAt, ...options } = getPdfIngestionJobOptions(job);
  const index = indexedAt
    ? Effect.void
    : Effect.interruptible(
        deps.pdfIngestion
          .dispatchIndexContent(contentEntityId)
          .pipe(Effect.retry(DISPATCH_RETRY)),
      ).pipe(
        Effect.andThen(
          deps.storage
            .updateIngestionJob(
              job.id,
              { options: { ...options, indexed_at: new Date().toISOString() } },
              "Failed to mark a PDF as indexed",
            )
            .pipe(Effect.ignore),
        ),
        Effect.uninterruptible,
      );
  const autoTag = (request: { id: string; userId: string }) =>
    deps.pdfIngestion
      .dispatchAutoTagContent({
        contentEntityId,
        userId: request.userId,
        processingRequestId: request.id,
      })
      .pipe(
        Effect.retry(DISPATCH_RETRY),
        Effect.catch((error) => {
          deps.logger.error("[pdf-ingestion-runner] Auto-tagging failed", {
            contentEntityId,
            processingRequestId: request.id,
            error,
          });
          return deps.saveContentEntityDeps.contentProcessingTriggerWorkflow
            .recordFailure({
              requestId: request.id,
              stage: "auto_tagging",
              error,
            })
            .pipe(Effect.retry(DATABASE_RETRY), Effect.uninterruptible);
        }),
      );

  return Effect.gen(function* () {
    const requests = yield* listProcessingRequests(deps, job);
    const [indexed] = yield* Effect.all(
      [
        Effect.result(index),
        Effect.forEach(
          requests.flatMap((request) => {
            const userId = request.user_id?.trim();
            return userId &&
              ["pending", "running"].includes(request.auto_tagging_status)
              ? [{ id: request.id, userId }]
              : [];
          }),
          autoTag,
          { concurrency: "unbounded", discard: true },
        ),
      ],
      { concurrency: "unbounded" },
    );
    if (Result.isFailure(indexed)) return yield* Effect.fail(indexed.failure);

    yield* deps.storage.updateIngestionJob(
      job.id,
      {
        status: "completed",
        finished_at: new Date().toISOString(),
        options,
      },
      "Failed to mark PDF ingestion job as completed",
    );
  });
}

/** Shows a final failure on the PDF and on the saves that wait for it. */
export function failPdfIngestion(
  deps: Parameters<typeof markPdfIngestionJobFailed>[0],
  { job, error }: { job: PdfIngestionJobRow; error: unknown },
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const requests = yield* listProcessingRequests(deps, job);
    yield* Effect.forEach(
      requests,
      (request) =>
        databaseStep(() =>
          deps.saveContentEntityDeps.contentProcessingWorkflow.markContentProcessingStageFailed(
            {
              deps: deps.saveContentEntityDeps,
              requestId: request.id,
              stage: "indexing",
              error,
            },
          ),
        ),
      { discard: true },
    );
    // Last, so a stop before this point makes the next start repeat it.
    yield* markPdfIngestionJobFailed(deps, {
      jobRow: job,
      message: getErrorMessage(error),
    });
  });
}

/**
 * Ends a job whose end began but was cut off, so that its PDF can get a new
 * job. Waits while another process has it. That process can also stop before
 * the end, so the job is read again afterwards.
 */
export function finishPdfIngestionJobEnd(
  deps: Parameters<typeof failPdfIngestion>[0] &
    Pick<PdfIngestionOperationContext, "workOwnership">,
  jobId: string,
): Effect.Effect<void, unknown> {
  const key = getPdfIngestionJobOwnershipKey(jobId);
  const end = Effect.gen(function* () {
    const job = yield* databaseStep(() => deps.storage.getIngestionJob(jobId));
    const message = job && getPdfIngestionJobEndMessage(job);
    if (!message || isPdfIngestionJobFinished(job)) return;
    yield* failPdfIngestion(deps, { job, error: new Error(message) });
  });
  return Effect.gen(function* () {
    const { acquired } = yield* deps.workOwnership.runIfFree(key, end);
    if (acquired) return;
    yield* deps.workOwnership.waitUntilFree(key);
    yield* finishPdfIngestionJobEnd(deps, jobId);
  });
}
