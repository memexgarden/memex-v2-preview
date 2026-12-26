import { Effect } from "effect";
import { ContentProcessingPendingError } from "~/features/content-processing/types";
import { attempt } from "../../core/utils/attempt";
import type { FunctionHandlerDeps } from "./save-content-entity-shared";

/**
 * Shows a failure of the work on its processing request, also an unexpected
 * exception. A stage that is still pending is not a failure.
 */
export function withProcessingFailureRecord<A>(params: {
  deps: FunctionHandlerDeps;
  processingRequestId?: string;
  work: Effect.Effect<A, unknown>;
}): Effect.Effect<A, unknown> {
  const { deps, processingRequestId, work } = params;
  if (!processingRequestId) return work;
  return work.pipe(
    Effect.catchDefect((defect) => Effect.fail(defect)),
    Effect.tapError((error) =>
      error instanceof ContentProcessingPendingError
        ? Effect.void
        : attempt(() =>
            deps.pageInteractionsRuntimeWorkflow.contentProcessing.failCurrentContentProcessingStage(
              { deps, requestId: processingRequestId, error },
            ),
          ),
    ),
  );
}
