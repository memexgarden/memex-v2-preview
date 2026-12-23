import { setTimeout as delay } from "node:timers/promises";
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
export async function runWithRetries(
  deps: {
    events: Pick<ExecutionEventSink, "append">;
    runAttempt(options: AttemptRetryOptions): Promise<void>;
  },
  params: { execution: AiExecution; signal: AbortSignal },
): Promise<void> {
  const { execution, signal } = params;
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
    try {
      await deps.runAttempt({
        retryAuthentication: retryAuthentication && !authenticationRetried,
        authenticationRetry: authenticationRetried,
        retryRateLimit:
          retryRateLimit &&
          rateLimitRetries < RATE_LIMIT_RETRY_DELAYS_MS.length,
      });
      return;
    } catch (error) {
      if (error instanceof RetrySummaryAuthenticationError) {
        authenticationRetried = true;
        console.warn("[provider-runtime] summary_authentication_retry", {
          executionId: execution.id,
          connectionId: execution.connectionId,
        });
        continue;
      }
      if (!(error instanceof RetryProviderRateLimitError)) throw error;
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
      await deps.events.append({
        execution,
        payload: {
          type: "status",
          status: "running",
          message: `Provider rate-limited; retrying in ${Math.ceil(delayMs / 1_000)} seconds (${rateLimitRetries}/${RATE_LIMIT_RETRY_DELAYS_MS.length}).`,
        },
      });
      try {
        await delay(delayMs, undefined, { signal });
      } catch (error) {
        // Let runAttempt record the interruption before doing any work.
        if (!signal.aborted) throw error;
      }
    }
  }
}
