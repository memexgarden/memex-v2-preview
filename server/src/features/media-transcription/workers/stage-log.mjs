import { Effect } from "effect";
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

export function runLoggedStep({
  requestId,
  step,
  details = {},
  operation,
  successDetails = null,
}) {
  return Effect.suspend(() => {
    const startedAt = Date.now();
    logStage(requestId, `${step} started`, details);

    return operation().pipe(
      Effect.tap((result) =>
        Effect.sync(() => {
          logStage(requestId, `${step} succeeded`, {
            ...details,
            durationMs: Date.now() - startedAt,
            ...(successDetails ? successDetails(result) : {}),
          });
        }),
      ),
      Effect.tapError((error) =>
        Effect.sync(() => {
          logStage(requestId, `${step} failed`, {
            ...details,
            durationMs: Date.now() - startedAt,
            message: error instanceof Error ? error.message : String(error),
            errorDetails: serializeErrorDetails(error),
          });
        }),
      ),
    );
  });
}

/** Logs work that takes long. The timer ends with the work. */
export function withWaitWarning(
  work,
  { requestId, message, details = {}, thresholdMs = SESSION_WAIT_WARNING_MS },
) {
  return Effect.acquireUseRelease(
    Effect.sync(() =>
      setTimeout(() => {
        logStage(requestId, message, {
          ...details,
          waitDurationMs: thresholdMs,
          thresholdMs,
        });
      }, thresholdMs),
    ),
    () => work,
    (timer) => Effect.sync(() => clearTimeout(timer)),
  );
}
