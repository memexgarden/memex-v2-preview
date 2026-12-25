import { Effect } from "effect";
import type { UserDoc } from "@app/common/features/users/types";
import type { AuthOperationContext } from "./operation-context";

type CommitContext = Pick<AuthOperationContext, "currentUser" | "events">;

/**
 * Takes, stores and announces the record of a session that is there. The
 * signal aborts when another account takes the session and its record.
 */
export function commitCurrentUserEffect(
  { currentUser, events }: CommitContext,
  {
    user,
    authUserId = user?.id ?? null,
    signal,
  }: {
    user: UserDoc | null;
    authUserId?: string | null;
    signal: AbortSignal;
  },
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    if (signal.aborted) return;
    currentUser.setUser(user);
    // Without a profile, the next read must ask the server again.
    currentUser.setHydratedAuthUserId(user ? authUserId : undefined);
    yield* Effect.tryPromise({
      try: () => currentUser.persist(),
      catch: (error) => error,
    });
    if (signal.aborted) return;
    events.emitDetached({
      type: "authStateChanged",
      user,
      hasAuthSession: true,
    });
  });
}
