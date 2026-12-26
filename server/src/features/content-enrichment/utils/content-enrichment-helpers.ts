import type {
  ContentEnrichmentEnricherInput,
  FunctionHandlerDeps,
} from "../../core/handlers/types";
import type { EnrichContentResult } from "../../core/utils/deferred-enrichment";

export type EnricherHandler = (
  payload: ContentEnrichmentEnricherInput,
  deps: FunctionHandlerDeps,
  options?: { signal?: AbortSignal },
) => Promise<EnrichContentResult>;
export async function loadWebEnricher(): Promise<EnricherHandler> {
  const module = await import("../handlers/enrich-web-content.js");
  return module.enrichWebContent;
}
