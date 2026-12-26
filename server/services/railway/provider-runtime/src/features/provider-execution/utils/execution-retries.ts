import { setTimeout as delay } from "node:timers/promises";
import { Effect } from "effect";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import type { AiExecution } from "../../core/types";
import type { ExecutionEventSink } from "./execution-event-writer";
import {
  RetryProviderRateLimitError,
  RetrySummaryAuthenticationError,
} from "./execution-failure";

const RATE_LIMIT_RETRY_DELAYS_MS = [5_000, 10_000, 20_000] as const;

export interface AttemptRetryOptions {
  /** Whether a rejected credential may start another attempt. */
  retryAuthentication: boolean;
  /** Whether this attempt follows one with a rejected credential. */
  authenticationRetry: boolean;
  /** Whether a rate limit may start another attempt. */
  retryRateLimit: boolean;
}

/**
 * Runs the attempts of one execution. Only tasks without tools can start
 * again, because a repeated tool call could change something twice.
 */
export function runWithRetries(
  deps: {
    events: Pick<ExecutionEventSink, "append">;
    runAttempt(options: AttemptRetryOptions): Effect.Effect<void, unknown>;
  },
  params: {
    execution: AiExecution;
    signal: AbortSignal;
    /** Ends the wait for the next attempt, which then records the outcome. */
    stopSignal: AbortSignal;
  },
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const { execution, signal, stopSignal } = params;
    const toolFree =
      !execution.request.mcpPolicy.memexGatewayEnabled &&
      execution.request.toolPolicy.deniedToolNames?.includes("*") === true;
    const retryAuthentication =
      toolFree &&
      execution.request.taskKind === "content_summary" &&
      execution.request.instructionProfile.id === "content_summary";
    const retryRateLimit =
      toolFree &&
      (retryAuthentication || execution.request.taskKind === "auto_tagging");
    let authenticationRetried = false;
    let rateLimitRetries = 0;

    while (true) {
      const outcome = yield* Effect.result(
        deps.runAttempt({
          retryAuthentication: retryAuthentication && !authenticationRetried,
          authenticationRetry: authenticationRetried,
          retryRateLimit:
            retryRateLimit &&
            rateLimitRetries < RATE_LIMIT_RETRY_DELAYS_MS.length,
        }),
      );
      if (outcome._tag === "Success") return;
      const error = outcome.failure;
      if (error instanceof RetrySummaryAuthenticationError) {
        authenticationRetried = true;
        console.warn("[provider-runtime] summary_authentication_retry", {
          executionId: execution.id,
          connectionId: execution.connectionId,
        });
        continue;
      }
      if (!(error instanceof RetryProviderRateLimitError)) {
        return yield* Effect.fail(error);
      }
      const delayMs =
        RATE_LIMIT_RETRY_DELAYS_MS[rateLimitRetries] +
        Math.floor(Math.random() * 1_000);
      rateLimitRetries += 1;
      console.warn("[provider-runtime] rate_limit_retry", {
        executionId: execution.id,
        connectionId: execution.connectionId,
        retry: rateLimitRetries,
        delayMs,
      });
      yield* Effect.tryPromise({
        try: () =>
          deps.events.append({
            execution,
            payload: {
              type: "status",
              status: "running",
              message: `Provider rate-limited; retrying in ${Math.ceil(delayMs / 1_000)} seconds (${rateLimitRetries}/${RATE_LIMIT_RETRY_DELAYS_MS.length}).`,
            },
          }),
        catch: (reason) => reason,
      });
      yield* Effect.tryPromise({
        try: (effectSignal) =>
          delay(delayMs, undefined, {
            signal: combineSignals(signal, stopSignal, effectSignal),
          }),
        catch: (reason) => reason,
      }).pipe(
        Effect.catch((reason) =>
          // Let runAttempt record the interruption before doing any work.
          signal.aborted || stopSignal.aborted
            ? Effect.void
            : Effect.fail(reason),
        ),
      );
    }
  });
}
