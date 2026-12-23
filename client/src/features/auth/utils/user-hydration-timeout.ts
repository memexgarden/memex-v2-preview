import { Cause, Effect, Exit, Result } from "effect";

const USER_HYDRATION_TIMEOUT_MS = 15_000;

// Separate from auth operation timeouts; timing out or interrupting this wait
// leaves a shared hydration producer running for other waiters.
export function withUserHydrationTimeoutEffect<T, E = unknown>(
  operation: Effect.Effect<T, E>,
  description: string,
): Effect.Effect<T, E | Error> {
  return operation.pipe(
    Effect.timeoutOrElse({
      duration: USER_HYDRATION_TIMEOUT_MS,
      orElse: () =>
        Effect.fail(
          new Error(
            `${description} timed out after ${USER_HYDRATION_TIMEOUT_MS}ms`,
          ),
        ),
    }),
  );
}

export async function withUserHydrationTimeout<T>(
  operation: Promise<T>,
  description: string,
): Promise<T> {
  const exit = await Effect.runPromiseExit(
    withUserHydrationTimeoutEffect(
      Effect.tryPromise({
        try: () => operation,
        catch: (error) => error,
      }),
      description,
    ),
  );
  if (Exit.isSuccess(exit)) return exit.value;
  const expected = Cause.findError(exit.cause);
  if (Result.isSuccess(expected)) throw expected.success;
  throw Cause.squash(exit.cause);
}
