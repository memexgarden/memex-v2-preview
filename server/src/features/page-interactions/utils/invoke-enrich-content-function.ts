import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import type { EnrichContentOutput } from "@app/common/features/cloud-functions/services/types";
import { invokeEnrichContentAndEnsureSuccess } from "../../core/utils/internal-function-invocation";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { SaveContentEnrichmentInput } from "../types";
import { autoTagSavedContent } from "./start-save-content-auto-tagging";

export function invokeEnrichContentFunction(
  params: SaveContentEnrichmentInput & { deps: FunctionHandlerDeps },
): Effect.Effect<EnrichContentOutput | null, unknown> {
  const { deps, ...input } = params;
  return Effect.gen(function* () {
    const result =
      yield* deps.pageInteractionsRuntimeWorkflow.enrichment.invokeEnrichContentFunction(
        {
          ...input,
          invokeEnrichment: (payload) =>
            invokeEnrichContentAndEnsureSuccess(deps, payload),
        },
      );
    if (result && !input.deferProcessingStageCompletion) {
      yield* closePendingAutoTagging(params);
    }
    return result;
  });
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
    yield* autoTagSavedContent({
      deps,
      contentEntityId,
      contentType,
      processingRequestId,
      authUserId: deps.userId ?? "",
    });
  });
}
