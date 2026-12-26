import { Effect } from "effect";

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
