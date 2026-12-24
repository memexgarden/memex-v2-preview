import { Effect } from "effect";
import { requestAuthSessionLock } from "@/features/core/utils/auth-session-lock";

/**
 * Keeps every auth client of the extension from writing this session, until
 * the extension reloads or the returned function runs. A sign-in that does
 * not end in time is not waited for.
 */
export function holdSession(storageKey: string): Effect.Effect<() => void> {
  return Effect.callback((resume) => {
    requestAuthSessionLock({
      lock: navigator.locks,
      storageKey,
      run: () =>
        new Promise<void>((release) => {
          resume(Effect.succeed(release));
        }),
    }).catch(() => resume(Effect.succeed(() => undefined)));
  });
}
