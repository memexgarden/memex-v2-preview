import { getErrorMessage } from "../../core/utils/error-message";
import type { FunctionHandlerDeps } from "./save-content-entity-shared";

export async function triggerMediaTranscriptionWorker(params: {
  deps: FunctionHandlerDeps;
  contentEntityId: string;
  requestIds: string[];
}): Promise<void> {
  const requestIds = [...new Set(params.requestIds.filter(Boolean))];
  if (requestIds.length === 0) {
    return;
  }

  try {
    await params.deps.services.mediaTranscriptionRunner.trigger({
      contentEntityId: params.contentEntityId,
      requestIds,
      claimBatchSize: requestIds.length,
      concurrency: Math.min(requestIds.length, 5),
    });
  } catch (error) {
    params.deps.services.backendSentry.captureException(error, {
      context: "media-transcription-worker-trigger",
      extras: {
        contentEntityId: params.contentEntityId,
        requestIds: requestIds.join(","),
        requestCount: requestIds.length,
      },
    });
    const errorMessage = await getErrorMessage(error);
    await Promise.all(
      requestIds.map((requestId) =>
        params.deps.pageInteractionsRuntimeWorkflow.contentProcessing
          .patchContentProcessingResult({
            deps: params.deps,
            requestId,
            resultPatch: {
              mediaTranscriptionWorker: {
                triggered: false,
                error: errorMessage,
              },
            },
          })
          .catch((patchError) => {
            params.deps.services.backendSentry.captureException(patchError, {
              context: "media-transcription-worker-trigger-result-patch",
              extras: {
                contentEntityId: params.contentEntityId,
                requestId,
              },
            });
          }),
      ),
    );
    throw error;
  }
}
