import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import type { EnrichContentOutput } from "@app/common/features/cloud-functions/services/types";
import type {
  EnrichContentResult,
  EnrichmentStopOptions,
} from "../../core/utils/deferred-enrichment";
import type { EnrichTiktokContentInput } from "../types";
import { backgroundWorkerServiceAuth } from "../../core/utils/background-worker-service-auth";

export async function enrichTiktokContent(
  payload: EnrichTiktokContentInput & { waitForEnrichment: true },
  deps: FunctionHandlerDeps,
  options?: EnrichmentStopOptions,
): Promise<EnrichContentResult>;
export async function enrichTiktokContent(
  payload: EnrichTiktokContentInput,
  deps: FunctionHandlerDeps,
  options?: EnrichmentStopOptions,
): Promise<EnrichContentOutput>;
export async function enrichTiktokContent(
  payload: EnrichTiktokContentInput,
  deps: FunctionHandlerDeps,
  options?: EnrichmentStopOptions,
): Promise<EnrichContentResult> {
  return deps.tiktokEnrichmentWorkflow.enrichTiktokContent(
    payload,
    deps.userId,
    options,
  );
}

export const enrichTiktokContentOptions: FunctionHandlerOptions = {
  requiresAuth: false,
  serviceAuth: backgroundWorkerServiceAuth,
};
