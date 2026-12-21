import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import type { EnrichContentResult } from "../../core/utils/deferred-enrichment";
import type { EnrichLinkedInContentInput } from "../logic/linkedin-post-enrichment-logic";

export async function enrichLinkedInContent(
  payload: EnrichLinkedInContentInput,
  deps: FunctionHandlerDeps,
): Promise<EnrichContentResult> {
  return deps.contentEnrichmentWorkflow.enrichLinkedInContent(payload, deps);
}

export const enrichLinkedInContentOptions: FunctionHandlerOptions = {
  requiresAuth: false,
};
