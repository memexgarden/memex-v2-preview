import { Effect } from "effect";
import { readAccountAccessToken } from "@/features/core/utils/require-current-account";
import { unlinkExtensionSessionForSignOut } from "./extension-session-link";
import type { AuthOperationContext } from "./operation-context";

const call = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (error) => error });

/** Ends the session, and each sign-in that started before. */
export function signOut(
  context: Parameters<typeof unlinkExtensionSessionForSignOut>[0] &
    Pick<AuthOperationContext, "authSession" | "currentUser">,
): Effect.Effect<void, unknown> {
  const { auth, authSession, currentUser } = context;
  // An unreadable session has no ID, and the sign-out then ends any session.
  const readSessionId = call(() => auth.getCurrentSessionId()).pipe(
    Effect.catch(() => Effect.succeed(undefined)),
  );
  return Effect.gen(function* () {
    authSession.startSignOut();
    const sessionId = yield* readSessionId;
    yield* unlinkExtensionSessionForSignOut(context);
    const nextSessionId = yield* readSessionId;
    // A sign-in that started during the unlink keeps its session and profile.
    if (
      sessionId !== undefined &&
      nextSessionId &&
      nextSessionId !== sessionId
    ) {
      return;
    }
    yield* call(() => currentUser.clear());
    yield* call(() => auth.signOut(sessionId ? { sessionId } : undefined));
  });
}

/** Deletes the account that asked for it, also when another one signs in. */
export function deleteAccount(
  {
    auth,
    authSession,
    cloudFunctions,
    currentUser,
  }: Pick<
    AuthOperationContext,
    "auth" | "authSession" | "cloudFunctions" | "currentUser"
  >,
  { userId }: { userId: string },
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const signal = authSession.profileSignal(userId);
    const accessToken = yield* readAccountAccessToken(auth, userId);
    yield* call(() =>
      cloudFunctions.call("delete-user-account", {}, { accessToken }),
    );
    // An account that signed in during the deletion keeps its profile.
    if (authSession.hasLeftAccount(userId, signal)) return;
    yield* call(() => currentUser.clear());
  });
}
