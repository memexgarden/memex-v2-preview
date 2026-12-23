import type { AiExecution } from "../../core/types";
import { AiRuntimeCitationValidationError } from "../../core/utils/common-runtime-values";
import type { UpdateExecutionParams } from "../../provider-state/types";
import type { ExecutionEventWriter } from "./execution-event-writer";
import {
  resolveExecutionFailure,
  RetryProviderRateLimitError,
  RetrySummaryAuthenticationError,
} from "./execution-failure";
import type { ExecutionLatencyRecorder } from "./execution-latency";
import type { ExecutionResources } from "./execution-resources";
import type { ProviderTurn } from "./provider-events";

type AttemptFailure = ReturnType<typeof resolveExecutionFailure> & {
  error: unknown;
};

/** Stops the provider, saves its credential, and says what went wrong. */
export async function resolveAttemptFailure(params: {
  error: unknown;
  resources: Pick<ExecutionResources, "process" | "subscriptionLease">;
  turn: ProviderTurn;
  latency: Pick<ExecutionLatencyRecorder, "record">;
  isCancellationPending: () => boolean;
  signal: AbortSignal;
}): Promise<AttemptFailure> {
  const { resources, turn, signal } = params;
  params.latency.record("failed");
  resources.process?.cancel();
  await resources.process?.wait().catch(() => undefined);
  let { error } = params;
  try {
    await resources.subscriptionLease?.flush();
  } catch (credentialError) {
    error = credentialError;
  }
  if (signal.aborted) error = signal.reason;
  return {
    error,
    ...resolveExecutionFailure({
      error,
      stderrTail: turn.stderrTail,
      providerErrorMessage: turn.providerErrorMessage,
      cancellationPending: params.isCancellationPending(),
      hasUnresolvedToolCalls: turn.unresolvedToolCalls.size > 0,
    }),
  };
}

/** The error that starts another attempt, when this failure allows one. */
export function getRetryError(
  failure: AttemptFailure,
  params: {
    retryRateLimit: boolean;
    retryAuthentication: boolean;
    responseCompleted: boolean;
    isCancellationPending: () => boolean;
    signal: AbortSignal;
  },
): Error | undefined {
  const { classified } = failure;
  if (
    params.signal.aborted ||
    failure.cancelled ||
    failure.outcomeUnknown ||
    params.responseCompleted ||
    params.isCancellationPending()
  ) {
    return undefined;
  }
  if (
    params.retryRateLimit &&
    classified.code === "rate_limited" &&
    classified.retryable
  ) {
    return new RetryProviderRateLimitError();
  }
  if (
    params.retryAuthentication &&
    classified.status === "waiting_for_authentication"
  ) {
    return new RetrySummaryAuthenticationError();
  }
  return undefined;
}

/** Saves the failure, and publishes it to clients. */
export async function reportAttemptFailure(
  storage: { updateExecution(params: UpdateExecutionParams): Promise<unknown> },
  params: {
    execution: AiExecution;
    failure: AttemptFailure;
    responseCompleted: boolean;
    sourceCount: number;
    events: Pick<ExecutionEventWriter, "append" | "flush">;
    subscriptionLease: ExecutionResources["subscriptionLease"];
  },
): Promise<void> {
  const { execution, events } = params;
  const { error, message, status, executionError } = params.failure;
  if (error instanceof AiRuntimeCitationValidationError) {
    console.warn("[provider-runtime] citation_rejected", {
      executionId: execution.id,
      reason: error.reason,
      message: error.message,
      sourceCount: params.sourceCount,
    });
  }
  if (params.responseCompleted) {
    console.error("Provider response finalization failed", {
      executionId: execution.id,
      error: message,
    });
  }
  await storage.updateExecution({
    userId: execution.userId,
    executionId: execution.id,
    status,
    error: executionError,
  });
  if (
    status === "waiting_for_authentication" ||
    status === "waiting_for_quota"
  ) {
    await events.append({ type: "status", status });
  }
  await events.append({ type: "error", error: executionError });
  await events.flush();
  if (params.subscriptionLease && status === "waiting_for_authentication") {
    await params.subscriptionLease.requireReauthentication();
  }
}
