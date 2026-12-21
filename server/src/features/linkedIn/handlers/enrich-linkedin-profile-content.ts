import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import type { EnrichContentResult } from "../../core/utils/deferred-enrichment";
import type { EnrichLinkedInProfileContentInput } from "../logic/linkedin-profile-enrichment-logic";

export async function enrichLinkedInProfileContent(
  payload: EnrichLinkedInProfileContentInput,
  deps: FunctionHandlerDeps,
): Promise<EnrichContentResult> {
  return deps.contentEnrichmentWorkflow.enrichLinkedInProfileContent(
    payload,
    deps,
  );
}

export const enrichLinkedInProfileContentOptions: FunctionHandlerOptions = {
  requiresAuth: false,
};
