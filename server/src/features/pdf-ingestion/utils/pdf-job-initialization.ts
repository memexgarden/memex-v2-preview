import { Effect } from "effect";
import {
  attempt,
  attemptSync,
  databaseStep,
  DATABASE_RETRY,
} from "../../core/utils/attempt";
import { onStop } from "../../core/utils/stop-within";
import type {
  PdfIngestionJobRow,
  PdfIngestionStageResult,
  PdfOpenedJobDocument,
} from "../types";
import {
  patchContentEntityMetadata,
  patchPdfFileMetadataBestEffort,
  patchPdfSourceFingerprintBestEffort,
} from "./pdf-content-entity-operations";
import { resolvePdfContentIdentity } from "./pdf-identity-resolution";
import {
  getErrorMessage,
  isUniqueConstraintError,
} from "./pdf-ingestion-errors";
import type {
  PdfIngestionOperationContext,
  PdfInitializeJobOptions,
} from "./pdf-ingestion-logic-types";
import { recordPdfIngestionProgress } from "./pdf-job-finalization";
import {
  getPdfIngestionJobOptions,
  type PdfJobUpload,
} from "./pdf-job-options";
import { openPdfIngestionJobDocument } from "./pdf-source-opening";
import {
  DEFAULT_PDF_VISION_MODEL,
  DEFAULT_PDF_VISION_PROMPT,
} from "./pdf-vision-model";

type PdfJobInitializationDeps = Pick<
  PdfIngestionOperationContext,
  | "storage"
  | "logger"
  | "pdfIngestion"
  | "pdfDocumentRenderer"
  | "safeOutboundRequests"
  | "openRouter"
  | "openRouterHeaders"
  | "sourceFetchTimeoutMs"
  | "sourceStorageBucket"
  | "saveContentEntityDeps"
>;

type FailedPdfJob = {
  jobRow: PdfIngestionJobRow;
  message: string;
  /** Keeps a job that changed after it was read. */
  onlyUnchanged?: boolean;
};

/** Ends the job alone. The PDF keeps its state. */
export function storeFailedPdfJob(
  deps: Pick<PdfJobInitializationDeps, "storage">,
  { jobRow, message, onlyUnchanged }: FailedPdfJob,
): Effect.Effect<void, unknown> {
  return databaseStep(() =>
    deps.storage.updateIngestionJob(
      jobRow.id,
      {
        status: "failed",
        error_message: message,
        finished_at: new Date().toISOString(),
      },
      "Failed to mark PDF ingestion job as failed",
      onlyUnchanged ? jobRow.updated_at : undefined,
    ),
  );
}

export function markPdfIngestionJobFailed(
  deps: PdfJobInitializationDeps,
  job: FailedPdfJob,
): Effect.Effect<void, unknown> {
  // No run takes a failed job again, so the job is the last write.
  return patchContentEntityMetadata(deps, {
    contentEntityId: job.jobRow.content_entity_id,
    metadataPatch: {
      status: "failed",
      ingestion_error: job.message,
    },
  }).pipe(Effect.andThen(storeFailedPdfJob(deps, job)));
}

/** Leaves the page jobs that exist as they are, and skips pages with a text. */
async function seedPdfPageJobs(
  deps: Pick<PdfJobInitializationDeps, "storage">,
  params: { jobId: string; totalPages: number; pageJobMaxAttempts: number },
) {
  await deps.storage.seedPageJobs({
    p_ingestion_job_id: params.jobId,
    p_total_pages: params.totalPages,
    p_default_max_attempts: Math.max(1, params.pageJobMaxAttempts),
  });
  await deps.storage.syncPageJobsFromPages(params.jobId);
}

/** Stores what the opened PDF shows, and one page job for each of its pages. */
function storeOpenedPdf(
  deps: PdfJobInitializationDeps,
  {
    jobRow,
    openedDocument,
    pageJobMaxAttempts,
  }: {
    jobRow: PdfIngestionJobRow;
    openedDocument: PdfOpenedJobDocument;
    pageJobMaxAttempts: number;
  },
): Effect.Effect<PdfIngestionStageResult, unknown> {
  const { totalPages, pdfMetadataPatch, sourceFingerprint, sourceBytes } =
    openedDocument;
  const isProvisional = Boolean(
    getPdfIngestionJobOptions(jobRow).provisional_content_entity_id,
  );
  return Effect.gen(function* () {
    const identity = isProvisional
      ? yield* resolvePdfContentIdentity(deps, {
          jobRow,
          sourceFingerprint,
          pdfMetadataPatch,
          sourceBytes,
        })
      : {
          contentEntityId: jobRow.content_entity_id,
          sourceStoragePath: jobRow.source_storage_path,
          identityStatus: "legacy",
        };
    const { contentEntityId } = identity;
    jobRow.content_entity_id = contentEntityId;
    jobRow.source_storage_path = identity.sourceStoragePath;

    if (!isProvisional) {
      yield* patchPdfFileMetadataBestEffort(deps, {
        contentEntityId,
        metadataPatch: {
          ...pdfMetadataPatch,
          canonical_fingerprint: sourceFingerprint,
          pdf_source_fingerprint: sourceFingerprint,
        },
        jobId: jobRow.id,
      });
      yield* patchPdfSourceFingerprintBestEffort(deps, {
        contentEntityId,
        fingerprint: sourceFingerprint,
        jobId: jobRow.id,
      });
    }

    // The page count marks the PDF as opened: a later run then only seeds pages.
    yield* databaseStep(() =>
      deps.storage.updateIngestionJob(
        jobRow.id,
        { total_pages: totalPages },
        "Failed to update PDF ingestion total page count",
      ),
    );

    if (identity.identityStatus === "superseded") {
      return {
        success: true,
        status: "noop",
        message: "PDF already exists; provisional job superseded",
        contentEntityId,
      };
    }

    yield* attempt(() =>
      seedPdfPageJobs(deps, {
        jobId: jobRow.id,
        totalPages,
        pageJobMaxAttempts,
      }),
    );
    yield* recordPdfIngestionProgress(deps, { jobId: jobRow.id });
    return {
      success: true,
      status: "running",
      message: `Initialized ${totalPages} PDF pages`,
      ...(isProvisional ? { contentEntityId } : {}),
    };
  });
}

/** A stop ends the opening of the PDF, but not the store of what it shows. */
export function initializePdfIngestionJob(
  deps: PdfJobInitializationDeps,
  { jobId, pageJobMaxAttempts, openedDocument }: PdfInitializeJobOptions,
): Effect.Effect<PdfIngestionStageResult, unknown> {
  const { storage, logger } = deps;
  const skipped = (message: string): PdfIngestionStageResult => {
    logger.info("[pdf-ingestion-runner] Skipping parent initialization", {
      jobId,
      reason: message,
    });
    return { success: true, status: "noop", message };
  };
  return Effect.gen(function* () {
    const startedAt = Date.now();
    logger.info("[pdf-ingestion-runner] Parent initialization started", {
      jobId,
    });
    const jobRow = yield* databaseStep(() => storage.getIngestionJob(jobId));
    if (!jobRow) return skipped("Job not found");
    if (jobRow.status === "completed") return skipped("Job already completed");
    if (jobRow.status === "failed" || jobRow.status === "cancelled") {
      return skipped(`Job already finalized with status ${jobRow.status}`);
    }

    if (jobRow.status === "running" && jobRow.total_pages > 0) {
      // The earlier run can have stopped before it stored every page job, or
      // after it stored the text of a page but not the page's outcome.
      yield* databaseStep(() =>
        seedPdfPageJobs(deps, {
          jobId,
          totalPages: jobRow.total_pages,
          pageJobMaxAttempts,
        }),
      );
      return skipped("Job already initialized");
    }

    const fail = (message: string) =>
      markPdfIngestionJobFailed(deps, { jobRow, message }).pipe(
        Effect.as({ success: false, status: "failed", message }),
      );

    const options = getPdfIngestionJobOptions(jobRow);
    const openings = Number(options.initialization_attempts ?? 0);
    if (openings >= pageJobMaxAttempts) {
      return yield* fail(
        `The worker stopped ${openings} times while it opened this PDF`,
      );
    }
    const storeOpenings = (count: number) => {
      jobRow.options = { ...options, initialization_attempts: count };
      return databaseStep(() =>
        storage.updateIngestionJob(
          jobId,
          {
            status: "running",
            finished_at: null,
            error_message: null,
            options: jobRow.options,
            started_at: jobRow.started_at ?? new Date(startedAt).toISOString(),
          },
          "Failed to mark PDF ingestion job as running",
        ),
      );
    };
    yield* storeOpenings(openings + 1);

    const store = (document: PdfOpenedJobDocument) =>
      storeOpenedPdf(deps, {
        jobRow,
        openedDocument: document,
        pageJobMaxAttempts,
      });
    const openAndStore = Effect.acquireUseRelease(
      attemptSync(() => deps.pdfDocumentRenderer.createSession()),
      (rendererSession) =>
        onStop(
          Effect.interruptible(
            openPdfIngestionJobDocument(deps, { jobRow, rendererSession }),
          ),
          // The limit is for a PDF that ends the process, not for a stop.
          () =>
            storeOpenings(openings).pipe(
              Effect.catch((error) =>
                Effect.sync(() =>
                  logger.warn(
                    "[pdf-ingestion-runner] could not give the opening back",
                    { jobId, error },
                  ),
                ),
              ),
            ),
        ).pipe(
          Effect.flatMap((document) =>
            store(document).pipe(
              // The end of the session releases a document that stays open.
              Effect.ensuring(
                Effect.ignore(attempt(() => document.renderer.destroy())),
              ),
            ),
          ),
        ),
      (rendererSession) => attempt(() => rendererSession.destroy()),
    );

    const result = yield* (
      openedDocument ? store(openedDocument) : openAndStore
    ).pipe(Effect.catch((error) => fail(getErrorMessage(error))));
    logger.info("[pdf-ingestion-runner] Parent initialization ended", {
      jobId,
      status: result.status,
      durationMs: Date.now() - startedAt,
    });
    return result;
  }).pipe(Effect.uninterruptible);
}

export function createPdfIngestionJobForInitialize(
  deps: PdfJobInitializationDeps,
  {
    contentEntityId,
    userId,
    sourceStoragePath,
    sourceUrl,
    sourceFileName,
    processingRequestId,
    upload,
  }: {
    contentEntityId: string;
    userId: string;
    sourceStoragePath: string;
    sourceUrl?: string | null | undefined;
    sourceFileName: string;
    processingRequestId?: string | undefined;
    upload: PdfJobUpload | null;
  },
): Effect.Effect<string, unknown> {
  const { storage } = deps;
  const findActiveJob = storage.findActiveIngestionJob(contentEntityId);
  const insertJob = attempt(() =>
    storage.insertIngestionJob({
      content_entity_id: contentEntityId,
      user_id: userId,
      status: "pending",
      model: DEFAULT_PDF_VISION_MODEL,
      transcription_prompt: DEFAULT_PDF_VISION_PROMPT,
      source_storage_path: sourceStoragePath,
      include_extracted_images: true,
      options: {
        source_url: sourceUrl ?? null,
        source_file_name: sourceFileName,
        canonical_content_entity_id: contentEntityId,
        processing_request_id: processingRequestId ?? null,
        ...(upload && {
          source_upload: {
            bucket: upload.bucket,
            storage_path: upload.storagePath,
          },
        }),
      },
    }),
  ).pipe(
    // The database keeps one active job for a PDF. Another start stored it
    // after the look before this insert.
    Effect.catch((error) =>
      isUniqueConstraintError(error)
        ? findActiveJob.pipe(
            Effect.flatMap((job) =>
              job ? Effect.succeed(job) : Effect.fail(error),
            ),
          )
        : Effect.fail(error),
    ),
  );
  return Effect.gen(function* () {
    const job = (yield* findActiveJob) ?? (yield* insertJob);
    if (!job?.id) {
      return yield* Effect.fail(
        new Error("Failed to create PDF ingestion job"),
      );
    }
    return job.id;
  }).pipe(Effect.retry(DATABASE_RETRY), Effect.uninterruptible);
}
