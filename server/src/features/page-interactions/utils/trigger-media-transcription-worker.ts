import { Effect } from "effect";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type { FunctionHandlerDeps } from "./save-content-entity-shared";

interface TriggerMediaTranscriptionParams {
  deps: FunctionHandlerDeps;
  contentEntityId: string;
  requestIds: string[];
}

export async function triggerMediaTranscriptionWorker(
  params: TriggerMediaTranscriptionParams,
): Promise<void> {
  const requestIds = [...new Set(params.requestIds.filter(Boolean))];
  if (requestIds.length === 0) {
    return;
  }
  const { mediaTranscriptionRunner, backendSentry } = params.deps.services;
  await runBoundaryEffect(
    Effect.tryPromise({
      try: () =>
        mediaTranscriptionRunner.trigger({
          contentEntityId: params.contentEntityId,
          requestIds,
        }),
      catch: (error) => error,
    }).pipe(
      Effect.tapError((error) => {
        backendSentry.captureException(error, {
          context: "media-transcription-worker-trigger",
          extras: {
            contentEntityId: params.contentEntityId,
            requestIds: requestIds.join(","),
            requestCount: requestIds.length,
          },
        });
        return Effect.forEach(
          requestIds,
          (requestId) => failUnstartedRequest({ ...params, requestId, error }),
          { concurrency: 5, discard: true },
        );
      }),
    ),
  );
}

/** A request that the worker already runs reports its own outcome. */
function failUnstartedRequest(
  params: TriggerMediaTranscriptionParams & {
    requestId: string;
    error: unknown;
  },
): Effect.Effect<void> {
  const { deps, requestId, error } = params;
  const { contentProcessing } = deps.pageInteractionsRuntimeWorkflow;
  return Effect.tryPromise({
    try: async () => {
      const request = await contentProcessing.loadContentProcessingRequest({
        deps,
        requestId,
      });
      if (request?.overall_status !== "queued") return;
      await contentProcessing.failCurrentContentProcessingStage({
        deps,
        requestId,
        error,
      });
    },
    catch: (failure) => failure,
  }).pipe(
    Effect.catch((failure) =>
      Effect.sync(() => {
        deps.services.backendSentry.captureException(failure, {
          context: "media-transcription-worker-trigger-record-failure",
          extras: { contentEntityId: params.contentEntityId, requestId },
        });
      }),
    ),
  );
}
