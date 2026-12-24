import { Effect } from "effect";
import { attempt, databaseStep } from "../../core/utils/attempt";
import type { PdfIngestionStageResult } from "../types";
import { patchContentEntityMetadata } from "./pdf-content-entity-operations";
import type { PdfIngestionOperationContext } from "./pdf-ingestion-logic-types";
import { addPdfUsage } from "./pdf-llm-usage";
import { enrichPdfMetadataFromFirstPagesBestEffort } from "./pdf-metadata-enrichment";
import { PDF_METADATA_EXTRACTION_PAGE_LIMIT } from "./pdf-metadata-extraction-progress";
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
export function recordPdfIngestionProgress(
  deps: PdfJobFinalizationDeps,
  { jobId }: { jobId: string },
): Effect.Effect<PdfIngestionStageResult, unknown> {
  const { storage } = deps;
  return Effect.gen(function* () {
    const jobRow = yield* databaseStep(() => storage.getIngestionJob(jobId));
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

    const contentEntityId = jobRow.content_entity_id;
    const [summary] = yield* databaseStep(() =>
      storage.summarizePageJobs(jobRow.id),
    );
    const completedPages = summary?.completed_count ?? 0;
    const totalPages = Math.max(jobRow.total_pages, summary?.total_count ?? 0);
    yield* databaseStep(() =>
      storage.updateIngestionJob(
        jobRow.id,
        {
          status: "running",
          finished_at: null,
          error_message: null,
          total_pages: totalPages,
          processed_pages: completedPages,
        },
        "Failed to store the progress of a PDF ingestion job",
      ),
    );

    if (summary && summary.failed_count > 0) {
      return {
        success: false,
        status: "failed",
        message:
          summary.first_failed_error ||
          "One or more PDF pages exceeded max attempts",
      };
    }

    const { extracted, usage } =
      yield* enrichPdfMetadataFromFirstPagesBestEffort(deps, {
        contentEntityId,
        model: jobRow.model?.trim() || DEFAULT_PDF_VISION_MODEL,
        totalPages,
        jobId,
      });
    if (extracted) {
      yield* databaseStep(() =>
        storage.updateIngestionJob(
          jobRow.id,
          { usage: addPdfUsage(jobRow.usage, usage) },
          "Failed to store the usage of a PDF metadata extraction",
        ),
      );
    }

    if (completedPages < totalPages) {
      // Start indexing after at least two pages are complete, while more
      // pages remain. The metadata step above handles the abstract. The
      // indexing after the last page repeats this one, so it may fail, and it
      // ends with the job.
      if (completedPages >= PDF_METADATA_EXTRACTION_PAGE_LIMIT) {
        yield* attempt((signal) =>
          deps.pdfIngestion.dispatchIndexContent(contentEntityId, { signal }),
        ).pipe(
          Effect.catch((error) =>
            Effect.sync(() =>
              deps.logger.error(
                "[pdf-ingestion-runner] Early summary index dispatch threw",
                { contentEntityId, error },
              ),
            ),
          ),
          Effect.forkChild,
        );
      }
      return {
        success: true,
        status: "running",
        message: `Processed ${completedPages} of ${totalPages} pages`,
      };
    }

    yield* databaseStep(() =>
      patchContentEntityMetadata(deps, {
        contentEntityId,
        metadataPatch: {
          status: "indexing-done",
          last_ingested_at: new Date().toISOString(),
          ingestion_error: null,
        },
      }),
    );
    return { success: true, status: "pages-done" };
  }).pipe(Effect.uninterruptible);
}
