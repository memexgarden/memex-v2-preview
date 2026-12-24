import { holdContentProcessingUntil } from "~/features/core/utils/content-processing-ownership";
import { type FunctionHandlerDeps } from "./save-content-entity-shared";

export function scheduleBackgroundSaveTask(params: {
  deps: FunctionHandlerDeps;
  promise: Promise<unknown>;
  processingRequestId?: string;
  contentEntityId?: string;
  contentType?: string;
}): void {
  const promise = holdContentProcessingUntil({
    deps: params.deps,
    requestId: params.processingRequestId,
    promise: params.promise,
  });
  params.deps.backgroundTaskTracker?.track({
    functionName: "save-content-entity",
    promise,
    contextLabel: "save-content-entity:wait-for-fetch-tail",
    payload: {
      contentEntityId: params.contentEntityId,
      contentType: params.contentType,
    },
  });

  const waitUntil = params.deps.services.edgeRuntime.getWaitUntil();
  if (waitUntil) {
    waitUntil(promise);
    return;
  }

  void promise;
}
