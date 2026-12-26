import { Effect, Result } from "effect";
import {
  DeepInfraUpstreamError,
  GroqUpstreamError,
  createStageError,
  isMissingAudioStreamError,
  resolveErrorStage,
  serializeErrorDetails,
} from "./worker-errors.mjs";
import { logStage } from "./stage-log.mjs";

const TRANSIENT_HTTP_STATUSES = new Set([408, 425, 429]);
const GROQ_NETWORK_CONNECTION_LOST_ERROR_PATTERN = "network connection lost";

function isLikelyRetryableMessage(message) {
  const normalized = String(message ?? "").toLowerCase();
  return (
    normalized.includes("fetch failed") ||
    normalized.includes("network") ||
    normalized.includes("timed out") ||
    normalized.includes("timeout") ||
    normalized.includes("socket") ||
    normalized.includes("econnreset") ||
    normalized.includes("connection reset") ||
    normalized.includes("connection lost") ||
    normalized.includes("tempor") ||
    normalized.includes("429") ||
    normalized.includes("503")
  );
}

export function isGroqNetworkConnectionLostError(error) {
  return (
    error instanceof GroqUpstreamError &&
    error.body
      .toLowerCase()
      .includes(GROQ_NETWORK_CONNECTION_LOST_ERROR_PATTERN)
  );
}

export function isTransientHttpStatus(status) {
  return TRANSIENT_HTTP_STATUSES.has(status) || status >= 500;
}

function isRetryableGroqUpstreamError(error) {
  if (!(error instanceof GroqUpstreamError)) {
    return false;
  }

  return (
    isTransientHttpStatus(error.status) ||
    isGroqNetworkConnectionLostError(error)
  );
}

export function isRetryableOperationError(error) {
  if (error instanceof GroqUpstreamError) {
    return isRetryableGroqUpstreamError(error);
  }

  if (error instanceof DeepInfraUpstreamError) {
    return isTransientHttpStatus(error.status);
  }

  if (isMissingAudioStreamError(error)) {
    return false;
  }

  const stage = resolveErrorStage(error);
  if (
    stage === "groq-audio-transcription-fetch" ||
    stage === "groq-audio-transcription-parse" ||
    stage === "deepinfra-audio-transcription-fetch" ||
    stage === "deepinfra-audio-transcription-parse" ||
    stage === "xai-file-stt-upstream-status" ||
    stage === "hls-playlist-fetch" ||
    stage === "hls-silence-analysis" ||
    stage === "hls-chunk-remux" ||
    stage === "hls-single-pass-remux"
  ) {
    return true;
  }

  return isLikelyRetryableMessage(
    error instanceof Error ? error.message : String(error),
  );
}

/** `operation` makes the Effect of one attempt. */
export function runWithRetry({
  details = {},
  isRetryable = isRetryableOperationError,
  maxAttempts,
  operation,
  requestId,
  stage,
}) {
  return Effect.gen(function* () {
    let attempt = 0;
    let lastError = null;

    while (attempt < maxAttempts) {
      attempt += 1;
      const startedAt = Date.now();
      logStage(requestId, `${stage} attempt started`, {
        ...details,
        attempt,
        maxAttempts,
      });

      const outcome = yield* Effect.result(operation(attempt));
      if (Result.isSuccess(outcome)) {
        logStage(requestId, `${stage} attempt succeeded`, {
          ...details,
          attempt,
          durationMs: Date.now() - startedAt,
          maxAttempts,
        });
        return outcome.success;
      }

      const error = outcome.failure;
      lastError = error;
      const retryable = attempt < maxAttempts && isRetryable(error);
      logStage(requestId, `${stage} attempt failed`, {
        ...details,
        attempt,
        durationMs: Date.now() - startedAt,
        errorDetails: serializeErrorDetails(error),
        maxAttempts,
        message: error instanceof Error ? error.message : String(error),
        retryable,
      });
      if (!retryable) {
        break;
      }

      yield* Effect.sleep(
        250 * 2 ** (attempt - 1) + Math.floor(Math.random() * 150),
      );
    }

    return yield* Effect.fail(
      createStageError(
        `${stage}-retry-exhausted`,
        lastError ?? new Error(`${stage} failed`),
        {
          ...details,
          attempts: attempt,
          retryBudget: maxAttempts,
        },
      ),
    );
  });
}
