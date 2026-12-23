import { Cause, Effect, Exit, Result } from "effect";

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

export async function withAuthTimeout<T>(
  operation: Promise<T>,
  description: string,
  timeoutMs: number = AUTH_OPERATION_TIMEOUT_MS,
): Promise<T> {
  const exit = await Effect.runPromiseExit(
    withAuthTimeoutEffect(
      Effect.tryPromise({
        try: () => operation,
        catch: (error) => error,
      }),
      description,
      timeoutMs,
    ),
  );
  if (Exit.isSuccess(exit)) return exit.value;
  const expected = Cause.findError(exit.cause);
  if (Result.isSuccess(expected)) throw expected.success;
  throw Cause.squash(exit.cause);
}
