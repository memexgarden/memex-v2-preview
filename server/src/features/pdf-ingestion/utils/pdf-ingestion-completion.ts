import { Effect, Result, Schedule } from "effect";
import type { PdfIngestionJobRow } from "../types";
import { attempt, DATABASE_RETRY } from "./pdf-effect";
import { getErrorMessage } from "./pdf-ingestion-errors";
import type { PdfIngestionOperationContext } from "./pdf-ingestion-logic-types";
import { markPdfIngestionJobFailed } from "./pdf-job-initialization";
import { getPdfIngestionJobRequestId } from "./pdf-job-options";

const DISPATCH_RETRY = {
  times: 2,
  schedule: Schedule.exponential("1 seconds"),
};

function listProcessingRequests(
  deps: Pick<PdfIngestionOperationContext, "storage">,
  job: PdfIngestionJobRow,
) {
  return attempt(() =>
    deps.storage.listProcessingRequests({
      contentEntityId: job.content_entity_id,
      jobRequestId: getPdfIngestionJobRequestId(job),
    }),
  ).pipe(Effect.retry(DATABASE_RETRY));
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
  const autoTag = (request: { id: string; userId: string }) =>
    attempt(() =>
      deps.pdfIngestion.dispatchAutoTagContent({
        contentEntityId,
        userId: request.userId,
        processingRequestId: request.id,
      }),
    ).pipe(
      Effect.retry(DISPATCH_RETRY),
      Effect.catch((error) => {
        deps.logger.error("[pdf-ingestion-runner] Auto-tagging failed", {
          contentEntityId,
          processingRequestId: request.id,
          error,
        });
        return attempt(() =>
          deps.saveContentEntityDeps.contentProcessingTriggerWorkflow.recordFailure(
            { requestId: request.id, stage: "auto_tagging", error },
          ),
        ).pipe(Effect.retry(DATABASE_RETRY));
      }),
    );

  return Effect.gen(function* () {
    const requests = yield* listProcessingRequests(deps, job);
    const [indexed] = yield* Effect.all(
      [
        Effect.result(
          attempt(() =>
            deps.pdfIngestion.dispatchIndexContent(contentEntityId),
          ).pipe(Effect.retry(DISPATCH_RETRY)),
        ),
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

    yield* attempt(() =>
      deps.storage.updateIngestionJob(
        job.id,
        { status: "completed", finished_at: new Date().toISOString() },
        "Failed to mark PDF ingestion job as completed",
      ),
    ).pipe(Effect.retry(DATABASE_RETRY));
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
        attempt(() =>
          deps.saveContentEntityDeps.contentProcessingWorkflow.markContentProcessingStageFailed(
            {
              deps: deps.saveContentEntityDeps,
              requestId: request.id,
              stage: "indexing",
              error,
            },
          ),
        ).pipe(Effect.retry(DATABASE_RETRY)),
      { discard: true },
    );
    // Last, so a stop before this point makes the next start repeat it.
    yield* attempt(() =>
      markPdfIngestionJobFailed(deps, {
        jobRow: job,
        message: getErrorMessage(error),
      }),
    ).pipe(Effect.retry(DATABASE_RETRY));
  });
}
