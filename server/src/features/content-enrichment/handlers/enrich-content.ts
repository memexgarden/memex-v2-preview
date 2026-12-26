import { Effect } from "effect";
import type {
  EnrichContentInput,
  EnrichContentOutput,
} from "@app/common/features/cloud-functions/services/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import { attempt } from "../../core/utils/attempt";
import { holdContentProcessingEffect } from "../../core/utils/content-processing-ownership";
import { backgroundWorkerServiceAuth } from "../../core/utils/background-worker-service-auth";

export function enrichContent(
  payload: EnrichContentInput,
  deps: FunctionHandlerDeps,
): Effect.Effect<EnrichContentOutput, unknown> {
  const enrich = attempt(() =>
    deps.contentEnrichmentRequestWorkflow.createLogic(deps),
  ).pipe(
    Effect.flatMap((enrichment) =>
      enrichment.enrichContent(
        // A billing exemption is only honoured for the worker credential.
        deps.isServiceRequest
          ? payload
          : { ...payload, skipBilling: undefined },
      ),
    ),
  );
  return holdContentProcessingEffect({
    deps,
    requestId: payload.processingRequestId,
    work: enrich,
  });
}

export const enrichContentOptions: FunctionHandlerOptions = {
  requiresAuth: false,
  serviceAuth: backgroundWorkerServiceAuth,
};
