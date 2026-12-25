import type { EnrichContentOutput } from "@app/common/features/cloud-functions/services/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type { EnrichmentStopOptions } from "../../core/utils/deferred-enrichment";

type EnrichAnnotationContentInput = {
  entity_id?: string;
  waitForEnrichment?: boolean;
};

export async function enrichAnnotationContent(
  payload: EnrichAnnotationContentInput,
  deps: FunctionHandlerDeps,
  options?: EnrichmentStopOptions,
): Promise<EnrichContentOutput> {
  const entityId = payload.entity_id?.trim();
  if (!entityId) {
    return {
      success: true,
      updated: false,
      message: "No-op: missing entity_id",
    };
  }

  if (!deps.userId) {
    throw new Error("Authentication required");
  }

  return runBoundaryEffect(
    deps.annotationEnrichmentWorkflow.enrich({
      entityId,
      userId: deps.userId,
      waitForEnrichment: payload.waitForEnrichment,
    }),
    options,
  );
}
