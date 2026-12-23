import { Cause, Effect, Result } from "effect";
import {
  diagnosticFields,
  diagnosticKey,
  diagnosticText,
} from "../../core/errors/diagnostics.js";

const failureNames = {
  expected: "Error",
  validation: "ValidationError",
  timeout: "TimeoutError",
  defect: "Defect",
};

function classify(error: unknown): keyof typeof failureNames {
  if (typeof error === "object" && error !== null) {
    if (
      Cause.isTimeoutError(error) ||
      ("name" in error && error.name === "TimeoutError") ||
      ("code" in error && error.code === "ETIMEDOUT")
    ) {
      return "timeout";
    }
    if (
      ("issues" in error && Array.isArray(error.issues)) ||
      ("name" in error && error.name === "ValidationError")
    ) {
      return "validation";
    }
    if ("name" in error && error.name === "Defect") return "defect";
  }
  return "expected";
}

// A transport can reject with AbortError even while its caller is active.
export function reportableFailure(input: unknown, context?: string) {
  if (!Cause.isCause(input)) {
    // runTask unwraps defects before it calls the logger.
    const kind =
      context === "Logic task failed with an unexpected defect"
        ? "defect"
        : classify(input);
    return { error: input, kind };
  }
  if (Cause.hasInterruptsOnly(input)) return null;
  const defect = Cause.findDefect(input);
  if (Result.isSuccess(defect))
    return { error: defect.success, kind: "defect" as const };
  const failure = Cause.findError(input);
  if (Result.isSuccess(failure))
    return { error: failure.success, kind: classify(failure.success) };
  return { error: input, kind: "defect" as const };
}

export function hostError(
  failure: NonNullable<ReturnType<typeof reportableFailure>>,
) {
  const error = new Error(failureNames[failure.kind]);
  error.name = failureNames[failure.kind];
  const { stack } = diagnosticFields({
    stack: failure.error instanceof Error ? failure.error.stack : undefined,
  });
  error.stack = typeof stack === "string" ? stack : "";
  return error;
}

// Rebuild the wire event. The SDK can add URLs, breadcrumbs and linked causes
// after capture, even if the caller supplied only an Error.
export function privateSentryEvent(
  event: {
    event_id?: string;
    timestamp?: number;
    environment?: string;
    release?: string;
    tags?: Record<string, unknown>;
    extra?: Record<string, unknown>;
    message?: string;
    fingerprint?: string[];
    exception?: unknown;
  },
  hint: { originalException?: unknown },
) {
  const { event_id, timestamp, environment, release } = event;
  const base = {
    type: undefined,
    event_id,
    timestamp,
    environment,
    release,
    platform: "javascript",
  };
  const context = event.tags?.context;
  const tags: Record<string, string> = {};
  if (typeof context === "string") tags.context = diagnosticKey(context);
  if (
    !event.exception &&
    event.message !== undefined &&
    hint.originalException === undefined
  ) {
    return {
      ...base,
      tags,
      message: diagnosticText(event.message),
      level: "info" as const,
    };
  }
  const failure = reportableFailure(hint.originalException, tags.context);
  if (!failure) return null;
  const { error } = failure;
  const kind =
    event.tags?.["failure-kind"] === "defect" ? "defect" : failure.kind;
  tags["failure-kind"] = kind;
  const severity = event.tags?.["error-class"];
  if (severity === "red" || severity === "yellow" || severity === "green") {
    tags["error-class"] = severity;
  }
  const extra = diagnosticFields(event.extra);
  if (error && typeof error === "object") {
    Object.assign(
      extra,
      diagnosticFields({
        code:
          "code" in error
            ? error.code
            : "errorCode" in error
              ? error.errorCode
              : undefined,
        status: "status" in error ? error.status : undefined,
        stack: error instanceof Error ? error.stack : undefined,
      }),
    );
  }
  return {
    ...base,
    level: "error" as const,
    tags,
    extra,
    fingerprint: event.fingerprint?.map(diagnosticKey) ?? [
      tags.context ?? "unknown",
      kind,
    ],
    exception: {
      values: [
        { type: failureNames[kind], value: tags.context ?? failureNames[kind] },
      ],
    },
  };
}

// A reporting failure must not replace the original failure or report itself.
export function sendDetachedReport(
  send: () => unknown,
  onFailure: (error: unknown) => void,
) {
  runDetachedReport(
    Effect.tryPromise({
      try: () => Promise.resolve(send()),
      catch: (error) => error,
    }),
    onFailure,
  );
}

export function runDetachedReport(
  work: Effect.Effect<unknown, unknown>,
  onFailure: (error: unknown) => void,
) {
  Effect.runFork(
    work.pipe(
      Effect.catchCause((cause) =>
        Effect.sync(() => onFailure(Cause.squash(cause))),
      ),
    ),
  );
}
