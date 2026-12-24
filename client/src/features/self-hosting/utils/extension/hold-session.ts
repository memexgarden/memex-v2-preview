import { Effect } from "effect";
import { getAuthSessionLockName } from "@/features/core/utils/auth-session-lock";

/** A sign-in that still runs after this time is not waited for. */
const SESSION_LOCK_TIMEOUT_MS = 10_000;

/**
 * Keeps every auth client of the extension from writing this session, until
 * the extension reloads or the returned function runs.
 */
export function holdSession(
  authStorageKey: string,
): Effect.Effect<() => void, never> {
  return Effect.callback((resume) => {
    navigator.locks
      .request(
        getAuthSessionLockName(authStorageKey),
        { signal: AbortSignal.timeout(SESSION_LOCK_TIMEOUT_MS) },
        () =>
          new Promise<void>((release) => {
            resume(Effect.succeed(release));
          }),
      )
      .catch(() => resume(Effect.succeed(() => undefined)));
  });
}
