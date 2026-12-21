import { invokeEnrichContentAndEnsureSuccess } from "../../cloud-functions/utils/internal-invoke";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { SaveContentEnrichmentInput } from "../types";

export function invokeEnrichContentFunction(
  params: SaveContentEnrichmentInput & { deps: FunctionHandlerDeps },
) {
  const { deps, ...input } = params;
  return deps.pageInteractionsRuntimeWorkflow.enrichment.invokeEnrichContentFunction(
    {
      ...input,
      invokeEnrichment: (payload) =>
        invokeEnrichContentAndEnsureSuccess(deps, payload),
    },
  );
}
