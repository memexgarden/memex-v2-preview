import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { UserDoc } from "@app/common/features/users/types";
import type { AuthOperationContext } from "./operation-context";

type CommitContext = Pick<AuthOperationContext, "currentUser" | "events">;

/** Takes, stores and announces the record of a session that is there. */
export function commitCurrentUser(
  context: CommitContext & Pick<AuthOperationContext, "authSession">,
  {
    user,
    authUserId = user?.id ?? null,
  }: { user: UserDoc | null; authUserId?: string | null },
): Promise<void> {
  const signal = context.authSession.profileSignal(authUserId);
  return runBoundaryEffect(
    commitCurrentUserEffect(context, { user, authUserId, signal }),
  );
}

/** The signal aborts when another account takes the session and its record. */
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
    currentUser.setHydratedAuthUserId(authUserId);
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
