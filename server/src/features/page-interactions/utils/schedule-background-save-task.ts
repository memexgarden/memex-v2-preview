import type { Effect } from "effect";
import { runBoundaryEffect } from "~/features/core/utils/boundary-effect";
import { holdContentProcessingEffect } from "~/features/core/utils/content-processing-ownership";
import type { FunctionHandlerDeps } from "./save-content-entity-shared";

/** Runs the work after the response. The process waits for it at a stop. */
export function scheduleBackgroundSaveTask(params: {
  deps: FunctionHandlerDeps;
  work: Effect.Effect<unknown, unknown>;
  processingRequestId?: string;
  contentEntityId?: string;
  contentType?: string;
}): void {
  // The hold starts here, before the save of the caller ends its own.
  const promise = runBoundaryEffect(
    holdContentProcessingEffect({
      deps: params.deps,
      requestId: params.processingRequestId,
      work: params.work,
    }),
  );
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
