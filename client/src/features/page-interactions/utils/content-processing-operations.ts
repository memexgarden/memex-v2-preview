import type {
  GetSaveContentBulkImportProgressInput,
  GetSaveContentBulkImportProgressOutput,
} from "@app/common/features/page-interactions/cloud-functions/types";
import type { OperationContext } from "./operation-context";

export async function subscribeToContentProcessingRealtime(
  ctx: OperationContext,
  params: {
    subscriptionId: string;
    jobId: string;
  },
): Promise<void> {
  ctx.deps.services.contentProcessingRealtime.subscribe({
    ...params,
    onReady: (ready) => {
      ctx.events.emitDetached({
        type: "contentProcessingRealtimeReady",
        ...ready,
      });
    },
    onChange: (change) => {
      ctx.events.emitDetached({
        type: "contentProcessingRealtimeChanged",
        ...change,
      });
    },
    onError: (error) => {
      ctx.events.emitDetached({
        type: "contentProcessingRealtimeError",
        subscriptionId: error.subscriptionId,
        jobId: error.jobId,
        errorMessage: error.error.message,
      });
    },
    onTranscriptionProgress: (update) => {
      ctx.events.emitDetached({
        type: "contentProcessingTranscriptionProgressChanged",
        ...update,
      });
    },
  });
}

export async function unsubscribeFromContentProcessingRealtime(
  ctx: OperationContext,
  params: {
    subscriptionId: string;
  },
): Promise<void> {
  ctx.deps.services.contentProcessingRealtime.unsubscribe(
    params.subscriptionId,
  );
}

export async function getSaveContentBulkImportProgress(
  ctx: OperationContext,
  params: GetSaveContentBulkImportProgressInput,
): Promise<GetSaveContentBulkImportProgressOutput> {
  const userId = (await ctx.deps.services.auth.getCurrentUser())?.uid;
  if (!userId) {
    return { items: [] };
  }

  return {
    items:
      await ctx.deps.storage.pageInteractions.getSaveContentBulkImportProgress({
        processingRequestIds: params.processingRequestIds,
        userId,
      }),
  };
}

export async function getContentProcessingTranscriptionProgress(
  ctx: OperationContext,
  params: { jobId: string },
) {
  const userId = (await ctx.deps.services.auth.getCurrentUser())?.uid;
  if (!userId) {
    return null;
  }

  return ctx.deps.storage.pageInteractions.getContentProcessingTranscriptionProgress(
    { requestId: params.jobId },
  );
}

export async function getActiveContentProcessingJobIdForContentEntity(
  ctx: OperationContext,
  params: {
    contentEntityId: string;
    createdAfter: string;
  },
) {
  const userId = (await ctx.deps.services.auth.getCurrentUser())?.uid;
  if (!userId) {
    return null;
  }

  return ctx.deps.storage.pageInteractions.getActiveContentProcessingRequestIdForContentEntity(
    { ...params, userId },
  );
}

export async function getContentProcessingJobStatus(
  ctx: OperationContext,
  params: { jobId: string },
) {
  const userId = (await ctx.deps.services.auth.getCurrentUser())?.uid;
  if (!userId) {
    return null;
  }

  const data =
    await ctx.deps.storage.pageInteractions.getContentProcessingWaitStatus({
      requestId: params.jobId,
    });
  if (!data) {
    return null;
  }
  // Read once the save has finished, when every stage has reported.
  const aiConnectionUnavailable =
    data.overall_status === "completed" || data.overall_status === "failed"
      ? await ctx.deps.storage.pageInteractions.getContentProcessingAiConnectionUnavailable(
          { requestId: params.jobId, userId },
        )
      : [];

  return {
    jobId: data.request_id,
    currentStage: data.current_stage,
    overallStatus: data.overall_status as
      "queued" | "running" | "completed" | "failed",
    fetchStatus: data.fetch_status as
      "pending" | "running" | "completed" | "failed" | "skipped",
    enrichmentStatus: data.enrichment_status as
      "pending" | "running" | "completed" | "failed" | "skipped",
    indexingStatus: data.indexing_status as
      "pending" | "running" | "completed" | "failed" | "skipped",
    autoTaggingStatus: data.auto_tagging_status as
      "pending" | "running" | "completed" | "failed" | "skipped",
    ...(data.content_entity_id
      ? { contentEntityId: data.content_entity_id }
      : {}),
    ...(data.last_error_message
      ? {
          error: data.last_error_message,
        }
      : {}),
    ...(aiConnectionUnavailable.length > 0 ? { aiConnectionUnavailable } : {}),
  };
}
