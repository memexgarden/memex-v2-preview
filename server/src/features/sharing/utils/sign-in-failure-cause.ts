import { diagnosticText } from "@app/common/features/core/errors/diagnostics";

function readField(error: unknown, field: string): unknown {
  return typeof error === "object" && error !== null
    ? Reflect.get(error, field)
    : undefined;
}

/**
 * The cause of a failed request to the sign-in server, for the error report.
 * The original error can hold an email address or an invite link, also in its
 * own cause, so only its safe parts go into the report.
 */
export function signInFailureCause(error: unknown): Error {
  const cause = new Error(
    diagnosticText(error instanceof Error ? error.message : String(error)),
  );
  const status = readField(error, "status");
  const code =
    readField(error, "code") ?? readField(readField(error, "cause"), "code");
  return Object.assign(
    cause,
    typeof status === "number" ? { status } : {},
    typeof code === "string" ? { code } : {},
  );
}
