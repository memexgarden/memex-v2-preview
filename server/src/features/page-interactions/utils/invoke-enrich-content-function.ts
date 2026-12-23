import { Effect } from "effect";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { invokeEnrichContentAndEnsureSuccess } from "../../core/utils/internal-function-invocation";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { SaveContentEnrichmentInput } from "../types";
import { autoTagSavedContent } from "./start-save-content-auto-tagging";

export async function invokeEnrichContentFunction(
  params: SaveContentEnrichmentInput & { deps: FunctionHandlerDeps },
) {
  const { deps, ...input } = params;
  const result =
    await deps.pageInteractionsRuntimeWorkflow.enrichment.invokeEnrichContentFunction(
      {
        ...input,
        invokeEnrichment: (payload) =>
          invokeEnrichContentAndEnsureSuccess(deps, payload),
      },
    );
  if (result && !input.deferProcessingStageCompletion) {
    await runBoundaryEffect(closePendingAutoTagging(params));
  }
  return result;
}

/**
 * The enrichment starts auto tagging only when all required media is ready.
 * After it ended, no later step does, so the stage would stay open.
 */
function closePendingAutoTagging(
  params: SaveContentEnrichmentInput & { deps: FunctionHandlerDeps },
): Effect.Effect<void, unknown> {
  const { deps, contentEntityId, contentType, processingRequestId } = params;
  if (!processingRequestId) {
    return Effect.void;
  }
  const { contentProcessing } = deps.pageInteractionsRuntimeWorkflow;
  return Effect.gen(function* () {
    const request = yield* attempt(() =>
      contentProcessing.loadContentProcessingRequest({
        deps,
        requestId: processingRequestId,
      }),
    );
    if (request?.auto_tagging_status !== "pending") {
      return;
    }
    yield* attempt(() =>
      autoTagSavedContent({
        deps,
        contentEntityId,
        contentType,
        processingRequestId,
        authUserId: deps.userId ?? "",
      }),
    );
  });
}

function attempt<A>(call: () => Promise<A>): Effect.Effect<A, unknown> {
  return Effect.tryPromise({ try: call, catch: (error) => error });
}
