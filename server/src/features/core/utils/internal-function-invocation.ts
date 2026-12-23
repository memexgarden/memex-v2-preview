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
import { holdContentProcessing } from "./content-processing-ownership";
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

export function triggerRegisteredFunctionBestEffort({
  deps,
  functionName,
  payload,
  contextLabel,
}: BestEffortInvokeParams): Promise<unknown> {
  const invoke = () =>
    invokeRegisteredFunctionOnce({ deps, functionName, payload });
  const recordInvocationFailure = async (error: unknown): Promise<null> => {
    deps.services.logger.error("Internal function invocation failed", {
      functionName,
      contextLabel,
      error: error,
    });
    if (
      functionName === "auto-tag-content" &&
      typeof payload.processing_request_id === "string"
    ) {
      reportAsyncEnrichmentIssue({
        backendSentry: deps.services.backendSentry,
        error,
        contentType:
          typeof payload.content_type === "string"
            ? payload.content_type
            : "unknown",
        stage: "auto-tag-content-trigger",
        entityId:
          typeof payload.content_entity_id === "string"
            ? payload.content_entity_id
            : undefined,
        userId:
          typeof payload.user_id === "string" ? payload.user_id : deps.userId,
      });
      await deps.contentProcessingTriggerWorkflow.recordFailure({
        requestId: payload.processing_request_id,
        stage: "auto_tagging",
        error,
      });
    }
    if (
      functionName === "index-content" &&
      typeof payload.entity_id === "string"
    ) {
      reportAsyncEnrichmentIssue({
        backendSentry: deps.services.backendSentry,
        error,
        contentType:
          typeof payload.type === "string" ? payload.type : "unknown",
        stage: "index-content-trigger",
        entityId: payload.entity_id,
        userId:
          typeof payload.user_id === "string" ? payload.user_id : deps.userId,
      });

      if (typeof payload.processing_request_id === "string") {
        await deps.contentProcessingTriggerWorkflow.recordFailure({
          requestId: payload.processing_request_id,
          stage: "indexing",
          error,
        });
      }

      void deps.pageInteractionsRuntimeWorkflow.failureInbox
        .recordAsyncIngestionFailure({
          entityId: payload.entity_id,
          failureCode: "index-content-trigger-failed",
          failureMessage: await getErrorMessage(error),
        })
        .catch((inboxError) => {
          deps.services.logger.error(
            "Error recording index-content trigger failure",
            { error: inboxError },
          );
        });
    }
    return null;
  };
  // The call can wait on another process before that process holds the request.
  const handledInvocationPromise = holdContentProcessing({
    deps,
    requestId:
      typeof payload.processing_request_id === "string"
        ? payload.processing_request_id
        : undefined,
    work: () => invoke().catch(recordInvocationFailure),
  });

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
