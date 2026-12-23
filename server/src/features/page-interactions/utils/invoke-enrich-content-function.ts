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
    await closePendingAutoTagging(params);
  }
  return result;
}

/**
 * The enrichment starts auto tagging only when all required media is ready.
 * After it ended, no later step does, so the stage would stay open.
 */
async function closePendingAutoTagging(
  params: SaveContentEnrichmentInput & { deps: FunctionHandlerDeps },
): Promise<void> {
  const { deps, contentEntityId, contentType, processingRequestId } = params;
  if (!processingRequestId) {
    return;
  }
  const request =
    await deps.pageInteractionsRuntimeWorkflow.contentProcessing.loadContentProcessingRequest(
      { deps, requestId: processingRequestId },
    );
  if (request?.auto_tagging_status !== "pending") {
    return;
  }
  await autoTagSavedContent({
    deps,
    contentEntityId,
    contentType,
    processingRequestId,
    authUserId: deps.userId ?? "",
  });
}
