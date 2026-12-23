import type { PdfIngestionStageResult, PdfLlmUsage } from "../types";
import { patchContentEntityMetadata } from "./pdf-content-entity-operations";
import type { PdfIngestionOperationContext } from "./pdf-ingestion-logic-types";
import { addPdfUsage, emptyPdfLlmUsage } from "./pdf-llm-usage";
import { enrichPdfMetadataFromFirstPagesBestEffort } from "./pdf-metadata-enrichment";
import { PDF_METADATA_EXTRACTION_PAGE_LIMIT } from "./pdf-metadata-extraction-progress";
import { pdfMetadataObject } from "./pdf-metadata-normalization";
import { DEFAULT_PDF_VISION_MODEL } from "./pdf-vision-model";

type PdfJobFinalizationDeps = Pick<
  PdfIngestionOperationContext,
  "storage" | "logger" | "pdfIngestion" | "openRouter" | "openRouterHeaders"
>;

/**
 * Stores how far the pages of a job are. The result is `pages-done` when only
 * the indexing and the auto-tagging remain: the job stays `running` for them,
 * so a restart does not lose them.
 */
export async function recordPdfIngestionProgress(
  deps: PdfJobFinalizationDeps,
  {
    jobId,
    usageDelta = emptyPdfLlmUsage(),
  }: { jobId: string; usageDelta?: PdfLlmUsage },
): Promise<PdfIngestionStageResult> {
  const { storage } = deps;
  const jobRow = await storage.getIngestionJob(jobId);
  if (!jobRow) {
    return { success: true, status: "noop", message: "Job not found" };
  }
  if (["completed", "failed", "cancelled"].includes(jobRow.status)) {
    return {
      success: true,
      status: "noop",
      message: `Job already finalized with status ${jobRow.status}`,
    };
  }

  const [summary] = await storage.summarizePageJobs(jobRow.id);
  const completedPages = summary?.completed_count ?? 0;
  const totalPages = Math.max(jobRow.total_pages, summary?.total_count ?? 0);
  const storeProgress = (usage: PdfLlmUsage) =>
    storage.updateIngestionJob(
      jobRow.id,
      {
        status: "running",
        finished_at: null,
        error_message: null,
        total_pages: totalPages,
        processed_pages: completedPages,
        usage,
      },
      "Failed to store the progress of a PDF ingestion job",
    );
  const pageUsage = addPdfUsage(pdfMetadataObject(jobRow.usage), usageDelta);

  if (summary && summary.failed_count > 0) {
    await storeProgress(pageUsage);
    return {
      success: false,
      status: "failed",
      message:
        summary.first_failed_error ||
        "One or more PDF pages exceeded max attempts",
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
  await storeProgress(addPdfUsage(pageUsage, metadataEnrichment.usage));

  if (completedPages < totalPages) {
    // Start indexing after at least two pages are complete, while more
    // pages remain. The metadata step above handles the abstract. The
    // indexing after the last page repeats this one, so it may fail.
    if (completedPages >= PDF_METADATA_EXTRACTION_PAGE_LIMIT) {
      void deps.pdfIngestion
        .dispatchIndexContent(jobRow.content_entity_id)
        .catch((error) => {
          deps.logger.error(
            "[pdf-ingestion-runner] Early summary index dispatch threw",
            { contentEntityId: jobRow.content_entity_id, error },
          );
        });
    }
    return {
      success: true,
      status: "running",
      message: `Processed ${completedPages} of ${totalPages} pages`,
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
  return { success: true, status: "pages-done" };
}
