import type { PdfIngestionStageResult } from "../types";
import {
  triggerIndexContentBestEffort,
  triggerAutoTagContentBestEffort,
} from "./pdf-content-dispatch";
import { patchContentEntityMetadata } from "./pdf-content-entity-operations";
import type {
  PdfIngestionOperationContext,
  PdfFinalizeJobOptions,
} from "./pdf-ingestion-logic-types";
import { emptyPdfLlmUsage, addPdfUsage } from "./pdf-llm-usage";
import { enrichPdfMetadataFromFirstPagesBestEffort } from "./pdf-metadata-enrichment";
import { PDF_METADATA_EXTRACTION_PAGE_LIMIT } from "./pdf-metadata-extraction-progress";
import { pdfMetadataObject } from "./pdf-metadata-normalization";
import { DEFAULT_PDF_VISION_MODEL } from "./pdf-vision-model";

type PdfJobFinalizationDeps = Pick<
  PdfIngestionOperationContext,
  "storage" | "logger" | "pdfIngestion" | "openRouter" | "openRouterHeaders"
>;

export async function fetchPdfIngestionJob(
  deps: PdfJobFinalizationDeps,
  { jobId }: { jobId: string },
) {
  return deps.storage.getIngestionJob(jobId);
}

export async function fetchPendingPdfAutoTaggingRequests(
  deps: PdfJobFinalizationDeps,
  {
    contentEntityId,
  }: {
    contentEntityId: string;
  },
) {
  const data =
    await deps.storage.listPendingAutoTaggingRequests(contentEntityId);
  return data.filter(
    (request): request is { id: string; user_id: string } =>
      typeof request.id === "string" &&
      typeof request.user_id === "string" &&
      request.user_id.trim().length > 0,
  );
}

export async function finalizePdfIngestionJob(
  deps: PdfJobFinalizationDeps,
  {
    jobId,
    usageDelta = emptyPdfLlmUsage(),
    triggerIndexContent = (input) => triggerIndexContentBestEffort(deps, input),
    triggerAutoTagContent = (input) =>
      triggerAutoTagContentBestEffort(deps, input),
  }: PdfFinalizeJobOptions,
): Promise<PdfIngestionStageResult> {
  const storage = deps.storage;
  const jobRow = await fetchPdfIngestionJob(deps, { jobId });
  if (!jobRow) {
    return { success: true, status: "noop", message: "Job not found" };
  }
  if (jobRow.status === "completed") {
    return {
      success: true,
      status: "completed",
      message: "Job already completed",
    };
  }
  if (jobRow.status === "failed" || jobRow.status === "cancelled") {
    return {
      success: true,
      status: jobRow.status,
      message: `Job already finalized with status ${jobRow.status}`,
    };
  }

  const summaryRows = await storage.summarizePageJobs(jobRow.id);

  const summary = summaryRows?.[0] ?? {
    total_count: 0,
    completed_count: 0,
    pending_count: 0,
    running_count: 0,
    failed_count: 0,
    first_failed_error: null,
  };
  const totalPages = Math.max(jobRow.total_pages ?? 0, summary.total_count);
  let usage = addPdfUsage(pdfMetadataObject(jobRow.usage), usageDelta);

  if (summary.failed_count > 0) {
    const failureMessage =
      summary.first_failed_error ||
      "One or more PDF pages exceeded max attempts";
    await storage.updateIngestionJob(
      jobRow.id,
      {
        status: "failed",
        error_message: failureMessage,
        finished_at: new Date().toISOString(),
        processed_pages: summary.completed_count,
        usage,
      },
      "Failed to mark PDF ingestion job as failed",
    );

    await patchContentEntityMetadata(deps, {
      contentEntityId: jobRow.content_entity_id,
      metadataPatch: {
        status: "failed",
        ingestion_error: failureMessage,
      },
    });

    return {
      success: false,
      status: "failed",
      message: failureMessage,
    };
  }

  const metadataEnrichment = await enrichPdfMetadataFromFirstPagesBestEffort(
    deps,
    {
      contentEntityId: jobRow.content_entity_id,
      model: jobRow.model?.trim() || DEFAULT_PDF_VISION_MODEL,
      totalPages,
      jobId,
    },
  );
  usage = addPdfUsage(usage, metadataEnrichment.usage);

  // Start indexing after at least two pages are complete, while more
  // pages remain. The metadata step above handles the abstract.
  if (
    summary.completed_count >= PDF_METADATA_EXTRACTION_PAGE_LIMIT &&
    summary.completed_count < totalPages
  ) {
    void triggerIndexContent({
      contentEntityId: jobRow.content_entity_id,
    }).catch((error) => {
      deps.logger.error(
        "[pdf-ingestion-runner] Early summary index dispatch threw",
        { contentEntityId: jobRow.content_entity_id, error },
      );
    });
  }

  if (summary.completed_count < totalPages) {
    await storage.updateIngestionJob(
      jobRow.id,
      {
        status: "running",
        finished_at: null,
        error_message: null,
        processed_pages: summary.completed_count,
        usage,
      },
      "Failed to mark PDF ingestion job as running",
    );

    return {
      success: true,
      status: "running",
      message: `Processed ${summary.completed_count} of ${totalPages} pages`,
    };
  }

  await patchContentEntityMetadata(deps, {
    contentEntityId: jobRow.content_entity_id,
    metadataPatch: {
      status: "indexing-done",
      last_ingested_at: new Date().toISOString(),
      ingestion_error: null,
    },
  });

  await storage.updateIngestionJob(
    jobRow.id,
    {
      status: "completed",
      finished_at: new Date().toISOString(),
      total_pages: totalPages,
      processed_pages: summary.completed_count,
      error_message: null,
      usage,
    },
    "Failed to mark PDF ingestion job as completed",
  );

  const pendingAutoTaggingRequests = await fetchPendingPdfAutoTaggingRequests(
    deps,
    {
      contentEntityId: jobRow.content_entity_id,
    },
  );

  // Dispatch indexing and pending auto-tagging after ingestion completes.
  // A dispatch failure here does not change the completed ingestion status.
  void triggerIndexContent({
    contentEntityId: jobRow.content_entity_id,
  }).catch((error) => {
    deps.logger.error("[pdf-ingestion-runner] Index-content dispatch threw", {
      contentEntityId: jobRow.content_entity_id,
      error,
    });
  });
  await Promise.all(
    pendingAutoTaggingRequests.map((request) =>
      triggerAutoTagContent({
        contentEntityId: jobRow.content_entity_id,
        userId: request.user_id,
        processingRequestId: request.id,
      }).catch((error) => {
        deps.logger.error(
          "[pdf-ingestion-runner] Auto-tag-content dispatch threw",
          {
            contentEntityId: jobRow.content_entity_id,
            processingRequestId: request.id,
            error,
          },
        );
      }),
    ),
  );

  deps.logger.info("[pdf-ingestion-runner] Job completed", {
    jobId,
    totalPages,
    pendingAutoTaggingRequests: pendingAutoTaggingRequests.length,
  });

  return {
    success: true,
    status: "completed",
  };
}
