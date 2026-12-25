import { Effect } from "effect";
import type { AuthOperationContext } from "./operation-context";

/**
 * A profile that stays missing can belong to an account that is gone. The
 * database answers that session with empty results, so only the auth server can
 * tell. The auth service ends the session when that server no longer knows it.
 * Without an answer from that server the session stays.
 */
export function checkSessionWithoutProfile(
  {
    auth,
    authSession,
    logger,
  }: Pick<AuthOperationContext, "auth" | "authSession" | "logger">,
  userId: string,
): Effect.Effect<void> {
  return Effect.suspend(() =>
    authSession.startSessionCheck(userId)
      ? Effect.tryPromise({
          try: () => auth.authStateReady(),
          catch: (error) => error,
        }).pipe(
          Effect.catch((error) =>
            Effect.sync(() =>
              logger.warn("Failed to check a session without a profile", {
                error,
              }),
            ),
          ),
        )
      : Effect.void,
  );
}
