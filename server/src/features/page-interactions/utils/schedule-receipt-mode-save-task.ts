import type { FunctionHandlerDeps } from "./save-content-entity-shared";
import type { SaveContentEntityWithProcessingRequestOperation } from "../logic/types";

export function scheduleReceiptModeSaveTask(params: {
  promise: ReturnType<SaveContentEntityWithProcessingRequestOperation>;
  backgroundTaskTracker: FunctionHandlerDeps["backgroundTaskTracker"];
  processingRequestId: string;
  edgeRuntime: FunctionHandlerDeps["services"]["edgeRuntime"];
}): void {
  const { promise } = params;
  params.backgroundTaskTracker?.track({
    functionName: "save-content-entity",
    promise,
    contextLabel: "save-content-entity:receipt-mode",
    payload: {
      processingRequestId: params.processingRequestId,
    },
  });

  const waitUntil = params.edgeRuntime.getWaitUntil();
  if (waitUntil) {
    waitUntil(promise);
    return;
  }

  void promise;
}
