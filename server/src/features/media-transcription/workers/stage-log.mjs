import { serializeErrorDetails } from "./worker-errors.mjs";

const SESSION_WAIT_WARNING_MS = 15 * 1000;

const defaultTranscriptionLogger = {
  info(message, fields) {
    process.stdout.write(`INFO ${message} ${JSON.stringify(fields)}\n`);
  },
};

export function emitTranscriptionSummary(logger, summary) {
  (logger ?? defaultTranscriptionLogger).info(
    "[media-transcription] completed",
    summary,
  );
}

export function logStage() {}

export async function runLoggedStep({
  requestId,
  step,
  details = {},
  operation,
  successDetails = null,
  failureDetails = null,
}) {
  const startedAt = Date.now();
  logStage(requestId, `${step} started`, details);

  try {
    const result = await operation();
    logStage(requestId, `${step} succeeded`, {
      ...details,
      durationMs: Date.now() - startedAt,
      ...(successDetails ? successDetails(result) : {}),
    });
    return result;
  } catch (error) {
    logStage(requestId, `${step} failed`, {
      ...details,
      durationMs: Date.now() - startedAt,
      message: error instanceof Error ? error.message : String(error),
      errorDetails: serializeErrorDetails(error),
      ...(failureDetails ? failureDetails(error) : {}),
    });
    throw error;
  }
}

export function startWaitWarning({
  requestId,
  message,
  details = {},
  thresholdMs = SESSION_WAIT_WARNING_MS,
}) {
  const startedAt = Date.now();
  const timeoutHandle = setTimeout(() => {
    logStage(requestId, message, {
      ...details,
      waitDurationMs: Date.now() - startedAt,
      thresholdMs,
    });
  }, thresholdMs);

  return () => {
    clearTimeout(timeoutHandle);
  };
}
