import { Effect } from "effect";
import type { AiExecution } from "../../core/types";
import { attempt } from "../../core/utils/attempt";
import { AiRuntimeCitationValidationError } from "../../core/utils/common-runtime-values";
import type { AiRuntimeStorageInterface } from "../../provider-state/types";
import type { ExecutionEventWriter } from "./execution-event-writer";
import {
  resolveExecutionFailure,
  RetryProviderRateLimitError,
  RetrySummaryAuthenticationError,
} from "./execution-failure";
import type { ExecutionLatencyRecorder } from "./execution-latency";
import type { ExecutionResources } from "./execution-resources";
import type { ProviderTurn } from "./provider-events";
import { saveOutcome } from "./save-outcome";
import { LEASE_LOST_EVENT_ID, SessionLeaseLostError } from "./session-lease";

type AttemptFailure = ReturnType<typeof resolveExecutionFailure> & {
  error: unknown;
};

/** Stops the provider, saves its credential, and says what went wrong. */
export function resolveAttemptFailure(params: {
  error: unknown;
  resources: Pick<ExecutionResources, "process" | "subscriptionLease">;
  turn: ProviderTurn;
  latency: Pick<ExecutionLatencyRecorder, "record">;
  isCancellationPending: () => boolean;
  signal: AbortSignal;
}): Effect.Effect<AttemptFailure> {
  const { resources, turn, signal } = params;
  return Effect.gen(function* () {
    params.latency.record("failed");
    resources.process?.cancel();
    yield* Effect.ignore(attempt(() => resources.process?.wait()));
    const providerError = yield* attempt(() =>
      resources.subscriptionLease?.flush(),
    ).pipe(
      Effect.match({
        onFailure: (credentialError) => credentialError,
        onSuccess: () => params.error,
      }),
    );
    const error = signal.aborted ? signal.reason : providerError;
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
  });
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

/**
 * Saves the failure, publishes it to clients, and asks for a new sign-in. Each
 * step runs, also when an earlier one fails. Then the first failure is raised.
 */
export function reportAttemptFailure(
  storage: Pick<AiRuntimeStorageInterface, "updateExecution">,
  params: {
    execution: AiExecution;
    failure: AttemptFailure;
    responseCompleted: boolean;
    sourceCount: number;
    events: Pick<ExecutionEventWriter, "append" | "flush">;
    subscriptionLease: ExecutionResources["subscriptionLease"];
  },
): Effect.Effect<void, unknown> {
  const { execution, events, subscriptionLease } = params;
  const { error, message, status, executionError } = params.failure;
  return Effect.gen(function* () {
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
    const steps: Effect.Effect<unknown, unknown>[] = [
      saveOutcome(
        storage.updateExecution({
          userId: execution.userId,
          executionId: execution.id,
          status,
          error: executionError,
        }),
      ),
    ];
    if (
      status === "waiting_for_authentication" ||
      status === "waiting_for_quota"
    ) {
      steps.push(attempt(() => events.append({ type: "status", status })));
    }
    steps.push(
      attempt(() =>
        events.append(
          { type: "error", error: executionError },
          error instanceof SessionLeaseLostError
            ? LEASE_LOST_EVENT_ID
            : undefined,
        ),
      ),
      attempt(() => events.flush()),
    );
    if (subscriptionLease && status === "waiting_for_authentication") {
      steps.push(attempt(() => subscriptionLease.requireReauthentication()));
    }
    const exits = [];
    for (const step of steps) exits.push(yield* Effect.exit(step));
    for (const exit of exits) yield* exit;
  });
}
