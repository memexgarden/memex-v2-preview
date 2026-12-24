import { Effect } from "effect";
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
  return Effect.gen(function* () {
    authSession.startSignOut();
    yield* call(() => unlinkExtensionSessionForSignOut(context));
    yield* call(() => currentUser.clear());
    yield* call(() => auth.signOut());
  });
}
