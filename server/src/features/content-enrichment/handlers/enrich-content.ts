import type {
  EnrichContentInput,
  EnrichContentOutput,
} from "@app/common/features/cloud-functions/services/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import { holdContentProcessing } from "../../core/utils/content-processing-ownership";
import { backgroundWorkerServiceAuth } from "../../core/utils/background-worker-service-auth";

export async function enrichContent(
  payload: EnrichContentInput,
  deps: FunctionHandlerDeps,
): Promise<EnrichContentOutput> {
  const enrichment =
    await deps.contentEnrichmentRequestWorkflow.createLogic(deps);
  // A billing exemption is only honoured for the worker credential.
  return holdContentProcessing({
    deps,
    requestId: payload.processingRequestId,
    work: () =>
      enrichment.enrichContent(
        deps.isServiceRequest
          ? payload
          : { ...payload, skipBilling: undefined },
      ),
  });
}

export const enrichContentOptions: FunctionHandlerOptions = {
  requiresAuth: false,
  serviceAuth: backgroundWorkerServiceAuth,
};
