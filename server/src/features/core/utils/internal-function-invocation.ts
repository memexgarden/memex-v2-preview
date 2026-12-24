import { Effect } from "effect";
import { attempt } from "./attempt";
import { runBoundaryEffect } from "./boundary-effect";
import type {
  EnrichContentInput,
  EnrichContentOutput,
  IndexContentInput,
  IndexContentOutput,
} from "@app/common/features/cloud-functions/services/types";
import type {
  AutoTagContentInput,
  AutoTagContentOutput,
} from "../../auto-tagging/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { holdContentProcessingEffect } from "./content-processing-ownership";
import type { RegisteredUnaryFunctionName } from "~/features/cloud-functions/types";
import { reportAsyncEnrichmentIssue } from "../../core/utils/async-enrichment-error-reporting";
import { getErrorMessage } from "../../core/utils/error-message";

type BestEffortInvokeParams = {
  deps: FunctionHandlerDeps;
  functionName: RegisteredUnaryFunctionName;
  payload: Record<string, unknown>;
  contextLabel: string;
};

type SuccessLikeFunctionOutput = {
  success?: boolean;
  message?: string;
};

async function invokeRegisteredFunctionOnce({
  deps,
  functionName,
  payload,
}: Omit<BestEffortInvokeParams, "contextLabel">): Promise<unknown> {
  if (deps.invokeRegisteredFunction) {
    return deps.invokeRegisteredFunction(functionName, payload, {
      userId: deps.userId,
    });
  }
  if (deps.invokeFunction && functionName === "index-content") {
    return deps.invokeFunction("index-content", payload as IndexContentInput);
  }
  if (deps.invokeFunction && functionName === "enrich-content") {
    return deps.invokeFunction("enrich-content", payload as EnrichContentInput);
  }

  return runBoundaryEffect(
    deps.services.cloudFunctions.invoke(functionName, payload),
  );
}

async function invokeRegisteredFunctionAndEnsureSuccess<Output>({
  deps,
  functionName,
  payload,
  failureMessage,
}: Omit<BestEffortInvokeParams, "contextLabel"> & {
  failureMessage?: string;
}): Promise<Output | null> {
  const result = (await invokeRegisteredFunctionOnce({
    deps,
    functionName,
    payload,
  })) as Output | null;

  const successLikeResult = result as SuccessLikeFunctionOutput | null;
  if (successLikeResult?.success === false) {
    throw new Error(
      successLikeResult.message ??
        failureMessage ??
        `${functionName} invocation returned success=false`,
    );
  }

  return result ?? null;
}

/**
 * Shows a call that failed on its processing request and to the user. The
 * records belong to the held work, so an orderly stop waits for them.
 */
function recordInvocationFailure(
  { deps, functionName, payload, contextLabel }: BestEffortInvokeParams,
  error: unknown,
): Effect.Effect<null, unknown> {
  const { services, contentProcessingTriggerWorkflow } = deps;
  const text = (value: unknown) =>
    typeof value === "string" ? value : undefined;
  const requestId = text(payload.processing_request_id);
  const userId = text(payload.user_id) ?? deps.userId;
  return Effect.gen(function* () {
    services.logger.error("Internal function invocation failed", {
      functionName,
      contextLabel,
      error,
    });
    if (functionName === "auto-tag-content" && requestId) {
      reportAsyncEnrichmentIssue({
        backendSentry: services.backendSentry,
        error,
        contentType: text(payload.content_type) ?? "unknown",
        stage: "auto-tag-content-trigger",
        entityId: text(payload.content_entity_id),
        userId,
      });
      yield* attempt(() =>
        contentProcessingTriggerWorkflow.recordFailure({
          requestId,
          stage: "auto_tagging",
          error,
        }),
      );
    }
    const entityId = text(payload.entity_id);
    if (functionName === "index-content" && entityId !== undefined) {
      reportAsyncEnrichmentIssue({
        backendSentry: services.backendSentry,
        error,
        contentType: text(payload.type) ?? "unknown",
        stage: "index-content-trigger",
        entityId,
        userId,
      });
      if (requestId !== undefined) {
        yield* attempt(() =>
          contentProcessingTriggerWorkflow.recordFailure({
            requestId,
            stage: "indexing",
            error,
          }),
        );
      }
      yield* attempt(() => getErrorMessage(error)).pipe(
        Effect.flatMap((failureMessage) =>
          attempt(() =>
            deps.pageInteractionsRuntimeWorkflow.failureInbox.recordAsyncIngestionFailure(
              {
                entityId,
                failureCode: "index-content-trigger-failed",
                failureMessage,
              },
            ),
          ),
        ),
        Effect.catch((inboxError) =>
          Effect.sync(() =>
            services.logger.error(
              "Error recording index-content trigger failure",
              { error: inboxError },
            ),
          ),
        ),
      );
    }
    return null;
  });
}

export function triggerRegisteredFunctionBestEffort(
  params: BestEffortInvokeParams,
): Promise<unknown> {
  const { deps, functionName, payload, contextLabel } = params;
  // The call can wait on another process before that process holds the request.
  const handledInvocationPromise = runBoundaryEffect(
    holdContentProcessingEffect({
      deps,
      requestId:
        typeof payload.processing_request_id === "string"
          ? payload.processing_request_id
          : undefined,
      work: attempt(() =>
        invokeRegisteredFunctionOnce({ deps, functionName, payload }),
      ).pipe(Effect.catch((error) => recordInvocationFailure(params, error))),
    }),
  );

  deps.backgroundTaskTracker?.track({
    functionName,
    promise: handledInvocationPromise,
    contextLabel,
    payload,
  });

  return handledInvocationPromise;
}

export async function triggerIndexContentBestEffort(
  deps: FunctionHandlerDeps,
  payload: IndexContentInput,
  contextLabel: string,
): Promise<IndexContentOutput | null> {
  return (await triggerRegisteredFunctionBestEffort({
    deps,
    functionName: "index-content",
    payload,
    contextLabel,
  })) as IndexContentOutput | null;
}

export async function triggerAutoTagContentBestEffort(
  deps: FunctionHandlerDeps,
  payload: AutoTagContentInput,
  contextLabel: string,
): Promise<AutoTagContentOutput | null> {
  return (await triggerRegisteredFunctionBestEffort({
    deps,
    functionName: "auto-tag-content",
    payload,
    contextLabel,
  })) as AutoTagContentOutput | null;
}

export async function invokeIndexContentAndEnsureSuccess(
  deps: FunctionHandlerDeps,
  payload: IndexContentInput,
): Promise<IndexContentOutput | null> {
  return invokeRegisteredFunctionAndEnsureSuccess<IndexContentOutput>({
    deps,
    functionName: "index-content",
    payload,
    failureMessage: "index-content invocation returned success=false",
  });
}

export async function invokeEnrichContentAndEnsureSuccess(
  deps: FunctionHandlerDeps,
  payload: EnrichContentInput,
): Promise<EnrichContentOutput | null> {
  return invokeRegisteredFunctionAndEnsureSuccess<EnrichContentOutput>({
    deps,
    functionName: "enrich-content",
    payload,
    failureMessage: "enrich-content invocation returned success=false",
  });
}
