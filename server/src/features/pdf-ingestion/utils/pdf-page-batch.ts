import type {
  PdfFailedPageUpdate,
  PdfPageBatchResult,
  PdfLlmUsage,
  PdfOpenedJobDocument,
  PdfPageJobRow,
} from "../types";
import {
  triggerIndexContentBestEffort,
  triggerAutoTagContentBestEffort,
} from "./pdf-content-dispatch";
import type {
  PdfIngestionOperationContext,
  PdfPageBatchOptions,
} from "./pdf-ingestion-logic-types";
import { finalizePdfIngestionJob } from "./pdf-job-finalization";
import { addUsageToMap, emptyPdfLlmUsage } from "./pdf-llm-usage";
import { createPageFailureOutcome } from "./pdf-page-lanes";
import {
  normalizeClaimedPageRow,
  PDF_PAGE_LANE_ACTIVE_LIMIT,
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
  | "pdfIngestion"
  | "pdfDocumentRenderer"
  | "safeOutboundRequests"
  | "openRouter"
  | "openRouterHeaders"
  | "sourceFetchTimeoutMs"
  | "sourceStorageBucket"
  | "saveContentEntityDeps"
  | "saveContentEntityFn"
>;

export async function applyPdfPageOutcome(
  deps: PdfPageBatchDeps,
  {
    completedPageJobIds,
    failedUpdates,
  }: {
    completedPageJobIds: string[];
    failedUpdates: PdfFailedPageUpdate[];
  },
) {
  if (completedPageJobIds.length === 0 && failedUpdates.length === 0) {
    return;
  }

  await deps.storage.applyPageJobOutcomes({
    p_completed_page_job_ids: completedPageJobIds,
    p_failed_updates: failedUpdates,
  });
}

export async function processPdfIngestionPageBatch(
  deps: PdfPageBatchDeps,
  {
    triggerIndexContent = (input) => triggerIndexContentBestEffort(deps, input),
    triggerAutoTagContent = (input) =>
      triggerAutoTagContentBestEffort(deps, input),
    pageStaleInterval,
    pageJobMaxAttempts,
    pageClaimBatchSize,
    ingestionJobId = null,
    processSinglePage = (input) => processSinglePdfPage(deps, input),
    openJobDocument = (input) => openPdfIngestionJobDocument(deps, input),
    finalizeJob = (input) => finalizePdfIngestionJob(deps, input),
  }: PdfPageBatchOptions,
): Promise<PdfPageBatchResult> {
  const claimedPageRows = await deps.storage.claimPageJobs({
    p_limit: Math.max(1, pageClaimBatchSize),
    p_stale_after: pageStaleInterval,
    p_ingestion_job_id: ingestionJobId ?? undefined,
  });

  const pageRows = (claimedPageRows ?? []).map(normalizeClaimedPageRow);
  deps.logger.info("[pdf-ingestion-runner] Page batch claim", {
    requested: Math.max(1, pageClaimBatchSize),
    claimed: pageRows.length,
  });

  if (pageRows.length === 0) {
    return {
      claimedCount: 0,
      completedCount: 0,
      retriedOrFailedCount: 0,
      finalizedCount: 0,
    };
  }

  const usageByJobId = new Map<string, PdfLlmUsage>();
  const affectedJobIds = new Set<string>();
  const documentContextByJobId = new Map<
    string,
    Promise<PdfOpenedJobDocument>
  >();
  const rendererSession = deps.pdfDocumentRenderer.createSession();
  const getDocumentContext = async (
    pageRow: PdfPageJobRow,
  ): Promise<PdfOpenedJobDocument> => {
    if (!documentContextByJobId.has(pageRow.ingestion_job_id)) {
      documentContextByJobId.set(
        pageRow.ingestion_job_id,
        openJobDocument({
          jobRow: pageRow,
          rendererSession,
        }),
      );
    }

    return documentContextByJobId.get(pageRow.ingestion_job_id)!;
  };

  let nextIndex = 0;
  let completedCount = 0;
  let retriedOrFailedCount = 0;

  const worker = async () => {
    while (nextIndex < pageRows.length) {
      const pageRow = pageRows[nextIndex];
      nextIndex += 1;
      affectedJobIds.add(pageRow.ingestion_job_id);

      try {
        const { renderer } = await getDocumentContext(pageRow);
        const usage = await processSinglePage({
          renderer,
          model: pageRow.model?.trim() || DEFAULT_PDF_VISION_MODEL,
          basePrompt:
            pageRow.transcription_prompt?.trim() || DEFAULT_PDF_VISION_PROMPT,
          reasoning: false,
          includeExtractedImages: pageRow.include_extracted_images,
          contentEntityId: pageRow.content_entity_id,
          pageNumber: pageRow.page_number,
          jobId: pageRow.ingestion_job_id,
        });

        completedCount += 1;
        addUsageToMap(usageByJobId, pageRow.ingestion_job_id, usage);
        await applyPdfPageOutcome(deps, {
          completedPageJobIds: [pageRow.page_job_id],
          failedUpdates: [],
        });
      } catch (error) {
        retriedOrFailedCount += 1;
        const result = createPageFailureOutcome({
          pageRow,
          error,
          pageJobMaxAttempts,
        });
        await applyPdfPageOutcome(deps, {
          completedPageJobIds: [],
          failedUpdates: [
            {
              page_job_id: result.pageJobId,
              status: result.status,
              attempts: result.attempts,
              last_error: result.last_error,
              next_retry_at: result.next_retry_at,
              finished_at: result.finished_at,
            },
          ],
        });
      }
    }
  };

  const workerCount = Math.max(
    1,
    Math.min(PDF_PAGE_LANE_ACTIVE_LIMIT, pageRows.length),
  );
  const outcomes = await Promise.allSettled(
    Array.from({ length: workerCount }, () => worker()),
  );
  let cleanupOutcomes;
  try {
    // A failed outcome write must not close a document while another page
    // still renders. All page workers settle before any renderer exits.
    cleanupOutcomes = await Promise.allSettled(
      [...documentContextByJobId.values()].map(async (contextPromise) => {
        let context;
        try {
          context = await contextPromise;
        } catch {
          return; // Partial-open cleanup belongs to the opener.
        }
        await context.renderer.destroy();
      }),
    );
  } finally {
    documentContextByJobId.clear();
    await rendererSession.destroy();
  }
  const failedWorker = outcomes.find(
    (outcome) => outcome.status === "rejected",
  );
  if (failedWorker) throw failedWorker.reason;
  for (const outcome of cleanupOutcomes) {
    if (outcome.status === "rejected") {
      deps.logger.warn(
        "[pdf-ingestion-runner] PDF document cleanup failed; renderer process terminated",
        { error: outcome.reason },
      );
    }
  }

  for (const jobId of affectedJobIds) {
    await finalizeJob({
      triggerIndexContent,
      triggerAutoTagContent,
      jobId,
      usageDelta: usageByJobId.get(jobId) ?? emptyPdfLlmUsage(),
    });
  }

  deps.logger.info("[pdf-ingestion-runner] Page batch summary", {
    claimed: pageRows.length,
    completed: completedCount,
    retriedOrFailed: retriedOrFailedCount,
    finalized: affectedJobIds.size,
  });

  return {
    claimedCount: pageRows.length,
    completedCount,
    retriedOrFailedCount,
    finalizedCount: affectedJobIds.size,
  };
}
