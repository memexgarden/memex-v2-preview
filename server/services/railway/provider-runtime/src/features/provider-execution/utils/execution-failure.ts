import { AiRuntimeCitationValidationError } from "../../core/utils/common-runtime-values";
import type { AiExecution } from "../../core/types";
import { describeError } from "../../core/utils/describe-error";
import { subscriptionAuthenticationFailure } from "../../core/utils/subscription-auth-failure";

export class ConnectionRevokedError extends Error {
  constructor() {
    super("The provider connection was disconnected.");
  }
}

export class RetrySummaryAuthenticationError extends Error {}

export class RetryProviderRateLimitError extends Error {}

export class ProviderToolExecutionError extends Error {
  constructor(
    readonly code: "tool_failed" | "mcp_failed",
    message: string,
  ) {
    super(message);
    this.name = "ProviderToolExecutionError";
  }
}

function combineFailureMessage(
  errorMessage: string,
  extraParts: readonly string[],
): string {
  const parts: string[] = [];
  const seenLines = new Set<string>();
  const addSeenLines = (text: string) => {
    for (const line of text.split("\n")) {
      const trimmedLine = line.trim();
      if (trimmedLine) seenLines.add(trimmedLine);
    }
  };

  const base = errorMessage.trim();
  if (base) {
    parts.push(base);
    addSeenLines(base);
  }

  for (const part of extraParts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (parts.some((existing) => existing.includes(trimmed))) continue;
    const distinctLines = trimmed.split("\n").filter((line) => {
      const trimmedLine = line.trim();
      return !trimmedLine || !seenLines.has(trimmedLine);
    });
    const cleaned = distinctLines.join("\n").trim();
    if (!cleaned) continue;
    parts.push(cleaned);
    addSeenLines(cleaned);
  }

  return parts.join("\n");
}

function classifyExecutionFailure(
  error: unknown,
  stderrTail: string,
  providerErrorMessage = "",
): {
  status: "failed" | "waiting_for_authentication" | "waiting_for_quota";
  code:
    | "authentication_required"
    | "quota_exhausted"
    | "rate_limited"
    | "runtime_incompatible"
    | "session_unrecoverable"
    | "invalid_result"
    | "tool_failed"
    | "mcp_failed"
    | "internal_error";
  message: string;
  retryable: boolean;
} {
  const errorMessage = (
    error instanceof Error ? error.message : String(error)
  ).trim();
  if (error instanceof AiRuntimeCitationValidationError) {
    return {
      status: "failed",
      code: "invalid_result",
      message: errorMessage,
      retryable: false,
    };
  }
  if (error instanceof ProviderToolExecutionError) {
    return {
      status: "failed",
      code: error.code,
      message: error.message,
      retryable: false,
    };
  }
  const supplementalOutput = combineFailureMessage("", [
    stderrTail,
    providerErrorMessage,
  ]);
  const message = combineFailureMessage(errorMessage, [
    stderrTail,
    providerErrorMessage,
  ]);
  const normalized = message.toLowerCase();
  const authenticationFailure = subscriptionAuthenticationFailure(
    error,
    supplementalOutput,
  );
  if (authenticationFailure) {
    return {
      status: "waiting_for_authentication",
      code: "authentication_required",
      message: authenticationFailure,
      retryable: false,
    };
  }
  if (
    /quota|usage limit|credit balance|insufficient credits/.test(normalized)
  ) {
    return {
      status: "waiting_for_quota",
      code: "quota_exhausted",
      message: "The provider account has exhausted its available quota.",
      retryable: false,
    };
  }
  if (/rate.?limit|\b429\b/.test(normalized)) {
    return {
      status: "waiting_for_quota",
      code: "rate_limited",
      message: "The provider temporarily rate-limited this connection.",
      retryable: true,
    };
  }
  if (
    /session.*(corrupt|missing|not found)|no conversation found|failed to restore|checksum mismatch/.test(
      normalized,
    )
  ) {
    return {
      status: "failed",
      code: "session_unrecoverable",
      message: "The provider-native session could not be restored.",
      retryable: false,
    };
  }
  if (
    /enoent|not found.*(codex|claude|grok)|unknown option|unsupported protocol/.test(
      normalized,
    )
  ) {
    return {
      status: "failed",
      code: "runtime_incompatible",
      message: "The pinned provider runtime is unavailable or incompatible.",
      retryable: false,
    };
  }
  return {
    status: "failed",
    code: "internal_error",
    message: describeError(
      /\b401\b|\bunauthorized\b/.test(normalized)
        ? errorMessage || message
        : message,
    ),
    retryable: true,
  };
}

/**
 * What a failed attempt means for its execution: the stored status, and the
 * error that its user sees.
 */
export function resolveExecutionFailure(params: {
  error: unknown;
  stderrTail: string;
  providerErrorMessage: string;
  cancellationPending: boolean;
  hasUnresolvedToolCalls: boolean;
}): {
  message: string;
  cancelled: boolean;
  outcomeUnknown: boolean;
  classified: ReturnType<typeof classifyExecutionFailure>;
  status: AiExecution["status"];
  executionError: NonNullable<AiExecution["error"]>;
} {
  const { error } = params;
  const revoked = error instanceof ConnectionRevokedError;
  const message = error instanceof Error ? error.message : String(error);
  const cancelled =
    message === "Execution cancelled" || params.cancellationPending;
  const outcomeUnknown =
    !revoked && !cancelled && params.hasUnresolvedToolCalls;
  const classified = classifyExecutionFailure(
    error,
    params.stderrTail,
    params.providerErrorMessage,
  );
  const status = revoked
    ? "interrupted"
    : cancelled
      ? "cancelled"
      : outcomeUnknown
        ? "outcome_unknown"
        : classified.status;
  const executionError = {
    code: revoked
      ? ("connection_revoked" as const)
      : cancelled
        ? ("cancelled" as const)
        : outcomeUnknown
          ? ("outcome_unknown" as const)
          : classified.code,
    // A stop is not a failure: keep the provider's exit log out of it.
    message: revoked
      ? message
      : cancelled
        ? "Execution cancelled"
        : outcomeUnknown
          ? `${classified.message} One or more tool outcomes are unknown; review before retrying.`
          : classified.message,
    retryable:
      !revoked && !cancelled && !outcomeUnknown && classified.retryable,
  };
  return {
    message,
    cancelled,
    outcomeUnknown,
    classified,
    status,
    executionError,
  };
}
