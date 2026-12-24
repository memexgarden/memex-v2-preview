import type { Json } from "@app/common/features/core/database/database.types";
import type { PdfIngestionJobRow, PdfIngestionStageResult } from "../types";
import {
  patchContentEntityMetadata,
  patchPdfFileMetadataBestEffort,
  patchPdfSourceFingerprintBestEffort,
} from "./pdf-content-entity-operations";
import { resolvePdfContentIdentity } from "./pdf-identity-resolution";
import { getErrorMessage } from "./pdf-ingestion-errors";
import type {
  PdfIngestionOperationContext,
  PdfInitializeJobOptions,
} from "./pdf-ingestion-logic-types";
import { recordPdfIngestionProgress } from "./pdf-job-finalization";
import { getPdfIngestionJobOptions } from "./pdf-job-options";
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

export async function markPdfIngestionJobFailed(
  deps: PdfJobInitializationDeps,
  {
    jobRow,
    message,
  }: {
    jobRow: PdfIngestionJobRow;
    message: string;
  },
) {
  await deps.storage.updateIngestionJob(
    jobRow.id,
    {
      status: "failed",
      error_message: message,
      finished_at: new Date().toISOString(),
    },
    "Failed to mark PDF ingestion job as failed",
  );

  await patchContentEntityMetadata(deps, {
    contentEntityId: jobRow.content_entity_id,
    metadataPatch: {
      status: "failed",
      ingestion_error: message,
    },
  });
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

export async function initializePdfIngestionJob(
  deps: PdfJobInitializationDeps,
  {
    jobId,
    pageJobMaxAttempts,
    openJobDocument = (input) => openPdfIngestionJobDocument(deps, input),
    ownsJobDocument = true,
  }: PdfInitializeJobOptions,
): Promise<PdfIngestionStageResult> {
  const storage = deps.storage;
  const startedAt = Date.now();
  deps.logger.info("[pdf-ingestion-runner] Parent initialization started", {
    jobId,
  });
  const jobRow = await storage.getIngestionJob(jobId);
  if (!jobRow) {
    deps.logger.info(
      "[pdf-ingestion-runner] Skipping parent initialization because the job is missing",
      { jobId },
    );
    return { success: true, status: "noop", message: "Job not found" };
  }
  if (jobRow.status === "completed") {
    deps.logger.info(
      "[pdf-ingestion-runner] Skipping parent initialization because the job is complete",
      { jobId },
    );
    return {
      success: true,
      status: "noop",
      message: "Job already completed",
    };
  }
  if (jobRow.status === "failed" || jobRow.status === "cancelled") {
    return {
      success: true,
      status: "noop",
      message: `Job already finalized with status ${jobRow.status}`,
    };
  }

  if (jobRow.status === "running" && jobRow.total_pages > 0) {
    // The earlier run can have stopped before it stored every page job, or
    // after it stored the text of a page but not the page's outcome.
    await seedPdfPageJobs(deps, {
      jobId: jobRow.id,
      totalPages: jobRow.total_pages,
      pageJobMaxAttempts,
    });
    return {
      success: true,
      status: "noop",
      message: "Job already initialized",
    };
  }

  const options = getPdfIngestionJobOptions(jobRow);
  const initializationAttempts = Number(options.initialization_attempts ?? 0);
  if (initializationAttempts >= pageJobMaxAttempts) {
    const message = `The worker stopped ${initializationAttempts} times while it opened this PDF`;
    await markPdfIngestionJobFailed(deps, { jobRow, message });
    return { success: false, status: "failed", message };
  }
  jobRow.options = {
    ...options,
    initialization_attempts: initializationAttempts + 1,
  };

  const runningPatch: {
    status: string;
    finished_at: null;
    error_message: null;
    options: Json;
    started_at?: string;
  } = {
    status: "running",
    finished_at: null,
    error_message: null,
    options: jobRow.options,
  };
  if (!jobRow.started_at) {
    runningPatch.started_at = new Date().toISOString();
  }

  await storage.updateIngestionJob(
    jobRow.id,
    runningPatch,
    "Failed to mark PDF ingestion job as running",
  );

  let openedDocument;
  try {
    openedDocument = await openJobDocument({
      jobRow,
    });
    const { totalPages, pdfMetadataPatch, sourceFingerprint, sourceBytes } =
      openedDocument;
    const shouldResolveProvisionalIdentity = Boolean(
      getPdfIngestionJobOptions(jobRow).provisional_content_entity_id,
    );
    const identityResolution = shouldResolveProvisionalIdentity
      ? await resolvePdfContentIdentity(deps, {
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
    jobRow.content_entity_id = identityResolution.contentEntityId;
    jobRow.source_storage_path = identityResolution.sourceStoragePath;

    await storage.updateIngestionJob(
      jobRow.id,
      { total_pages: totalPages },
      "Failed to update PDF ingestion total page count",
    );

    if (!shouldResolveProvisionalIdentity) {
      await patchPdfFileMetadataBestEffort(deps, {
        contentEntityId: jobRow.content_entity_id,
        metadataPatch: {
          ...(pdfMetadataPatch ?? {}),
          ...(sourceFingerprint
            ? {
                canonical_fingerprint: sourceFingerprint,
                pdf_source_fingerprint: sourceFingerprint,
              }
            : {}),
        },
        jobId: jobRow.id,
      });

      if (sourceFingerprint) {
        await patchPdfSourceFingerprintBestEffort(deps, {
          contentEntityId: jobRow.content_entity_id,
          fingerprint: sourceFingerprint,
          jobId: jobRow.id,
        });
      }
    }

    if (identityResolution.identityStatus === "superseded") {
      return {
        success: true,
        status: "noop",
        message: "PDF already exists; provisional job superseded",
        contentEntityId: identityResolution.contentEntityId,
      };
    }

    await seedPdfPageJobs(deps, {
      jobId: jobRow.id,
      totalPages,
      pageJobMaxAttempts,
    });

    await recordPdfIngestionProgress(deps, { jobId: jobRow.id });

    deps.logger.info("[pdf-ingestion-runner] Parent initialization completed", {
      jobId,
      totalPages,
      durationMs: Date.now() - startedAt,
    });

    return {
      success: true,
      status: "running",
      message: `Initialized ${totalPages} PDF pages`,
      ...(shouldResolveProvisionalIdentity
        ? { contentEntityId: identityResolution.contentEntityId }
        : {}),
    };
  } catch (error) {
    const message = getErrorMessage(error);
    await markPdfIngestionJobFailed(deps, { jobRow, message });

    return {
      success: false,
      status: "failed",
      message,
    };
  } finally {
    if (ownsJobDocument) await openedDocument?.renderer.destroy();
  }
}

export async function createPdfIngestionJobForInitialize(
  deps: PdfJobInitializationDeps,
  {
    contentEntityId,
    userId,
    sourceStoragePath,
    sourceUrl,
    sourceFileName,
    processingRequestId,
  }: {
    contentEntityId: string;
    userId: string;
    sourceStoragePath: string;
    sourceUrl?: string | null | undefined;
    sourceFileName: string;
    processingRequestId?: string | undefined;
  },
) {
  const storage = deps.storage;
  const existingJob = await storage.findActiveIngestionJob(contentEntityId);
  if (existingJob?.id) {
    return existingJob.id;
  }

  const insertedJob = await storage.insertIngestionJob({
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
    },
  });
  if (!insertedJob?.id) {
    throw new Error("Failed to create PDF ingestion job");
  }
  return insertedJob.id;
}
