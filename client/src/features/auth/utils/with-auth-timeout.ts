import { Effect } from "effect";

const AUTH_OPERATION_TIMEOUT_MS = 10_000;

export class AuthOperationTimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AuthOperationTimeoutError";
  }
}

// Only the caller's wait times out; an already-submitted SDK call keeps running.
export function withAuthTimeoutEffect<T, E = unknown>(
  operation: Effect.Effect<T, E>,
  description: string,
  timeoutMs: number = AUTH_OPERATION_TIMEOUT_MS,
): Effect.Effect<T, E | AuthOperationTimeoutError> {
  return operation.pipe(
    Effect.timeoutOrElse({
      duration: timeoutMs,
      orElse: () =>
        Effect.fail(
          new AuthOperationTimeoutError(
            `${description} timed out after ${timeoutMs}ms`,
          ),
        ),
    }),
  );
}
