import type { EnrichContentOutput } from "@app/common/features/cloud-functions/services/types";
import type { WrapperDeps, WrapperOptions } from "@shared/wrapper.ts";
import { backgroundWorkerServiceAuth } from "../../core/utils/background-worker-service-auth";
import type { EnrichContentResult } from "../../content-enrichment/types";
import { runEnrichment } from "../../core/utils/deferred-enrichment";
import type { EnrichFacebookContentInput } from "../logic/facebook-logic";
import { FacebookLogic as FacebookLogicImplementation } from "../logic/facebook-logic";
import type { FacebookContentEnrichmentCollaborators } from "../utils/content-enrichment";

export { FacebookLogic } from "../logic/facebook-logic";
export type { EnrichFacebookContentInput } from "../logic/facebook-logic";

export async function enrichFacebookContent(
  payload: EnrichFacebookContentInput & { waitForEnrichment: true },
  deps: WrapperDeps,
  contentEnrichment: FacebookContentEnrichmentCollaborators,
): Promise<EnrichContentResult>;
export async function enrichFacebookContent(
  payload: EnrichFacebookContentInput,
  deps: WrapperDeps,
  contentEnrichment: FacebookContentEnrichmentCollaborators,
): Promise<EnrichContentOutput>;
export async function enrichFacebookContent(
  payload: EnrichFacebookContentInput,
  deps: WrapperDeps,
  contentEnrichment: FacebookContentEnrichmentCollaborators,
): Promise<EnrichContentResult> {
  const logic = new FacebookLogicImplementation({
    handler: deps,
    contentEnrichment,
  });
  return runEnrichment(logic.enrichFacebookContent(payload), {
    waitForEnrichment: payload.waitForEnrichment,
    createResult: contentEnrichment.createDeferredEnrichContentResult,
  });
}

export const enrichFacebookContentOptions: WrapperOptions = {
  requiresAuth: false,
  serviceAuth: backgroundWorkerServiceAuth,
};
