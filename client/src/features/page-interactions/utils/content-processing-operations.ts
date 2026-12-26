import { Effect } from "effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import type {
  GetSaveContentBulkImportProgressInput,
  GetSaveContentBulkImportProgressOutput,
} from "@app/common/features/page-interactions/handlers/types";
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

/** Reads for the signed-in user. The caller or a cleanup can stop it. */
function readForUser<A>({
  ctx,
  signedOut,
  read,
}: {
  ctx: OperationContext;
  signedOut: A;
  read: (userId: string) => Effect.Effect<A, unknown>;
}): Promise<A> {
  return ctx.withRpcReadSignal((signal) =>
    runRpcRead(
      Effect.gen(function* () {
        const user = yield* cacheRead(() =>
          ctx.deps.services.auth.getCurrentUser(),
        );
        return user?.uid ? yield* read(user.uid) : signedOut;
      }),
      signal,
    ),
  );
}

export function getSaveContentBulkImportProgress(
  ctx: OperationContext,
  params: GetSaveContentBulkImportProgressInput,
): Promise<GetSaveContentBulkImportProgressOutput> {
  return readForUser({
    ctx,
    signedOut: { items: [] },
    read: (userId) =>
      cacheRead(async (signal) => ({
        items:
          await ctx.deps.storage.pageInteractions.getSaveContentBulkImportProgress(
            { processingRequestIds: params.processingRequestIds, userId },
            { signal },
          ),
      })),
  });
}

export function getContentProcessingTranscriptionProgress(
  ctx: OperationContext,
  params: { jobId: string },
) {
  return readForUser({
    ctx,
    signedOut: null,
    read: () =>
      cacheRead((signal) =>
        ctx.deps.storage.pageInteractions.getContentProcessingTranscriptionProgress(
          { requestId: params.jobId },
          { signal },
        ),
      ),
  });
}

export function getActiveContentProcessingJobIdForContentEntity(
  ctx: OperationContext,
  params: {
    contentEntityId: string;
    createdAfter: string;
  },
) {
  return readForUser({
    ctx,
    signedOut: null,
    read: (userId) =>
      cacheRead((signal) =>
        ctx.deps.storage.pageInteractions.getActiveContentProcessingRequestIdForContentEntity(
          { ...params, userId },
          { signal },
        ),
      ),
  });
}

export function getContentProcessingJobStatus(
  ctx: OperationContext,
  params: { jobId: string },
) {
  return readForUser({
    ctx,
    signedOut: null,
    read: (userId) => readJobStatus(ctx, { ...params, userId }),
  });
}

export function readJobStatus(
  { deps: { storage } }: OperationContext,
  { jobId, userId }: { jobId: string; userId: string },
) {
  return Effect.gen(function* () {
    const data = yield* cacheRead((signal) =>
      storage.pageInteractions.getContentProcessingWaitStatus(
        { requestId: jobId },
        { signal },
      ),
    );
    if (!data) {
      return null;
    }
    // Read once the save has finished, when every stage has reported.
    const aiConnectionUnavailable =
      data.overall_status === "completed" || data.overall_status === "failed"
        ? yield* cacheRead((signal) =>
            storage.pageInteractions.getContentProcessingAiConnectionUnavailable(
              { requestId: jobId, userId },
              { signal },
            ),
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
      ...(aiConnectionUnavailable.length > 0
        ? { aiConnectionUnavailable }
        : {}),
    };
  });
}
