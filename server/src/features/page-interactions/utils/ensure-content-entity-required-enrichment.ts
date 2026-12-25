import type { Effect } from "effect";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { invokeEnrichContentAndEnsureSuccess } from "../../core/utils/internal-function-invocation";
import type { FunctionHandlerDeps } from "../../core/handlers/types";

export function ensureContentEntityRequiredEnrichment(params: {
  deps: FunctionHandlerDeps;
  entity: ContentEntity;
  allowUnavailableTranscripts?: boolean;
}): Effect.Effect<ContentEntity, unknown> {
  const { deps, ...input } = params;
  return deps.pageInteractionsRuntimeWorkflow.enrichment.ensureContentEntityRequiredEnrichment(
    {
      ...input,
      invokeEnrichment: (payload) =>
        invokeEnrichContentAndEnsureSuccess(deps, payload),
    },
  );
}
