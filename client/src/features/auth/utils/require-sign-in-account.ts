import { Effect } from "effect";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import type { AuthOperationContext } from "./operation-context";

/** Fails when the account of a sign-in is no longer the signed-in one. */
export type SignInAccountCheck = Effect.Effect<void, AccountChangedError>;

/**
 * Call it before the first request of a sign-in, and call the result as soon
 * as the session is there. The check then fails when the user signed out after
 * the start, or when another account took the session.
 */
export function watchSignIn(
  authSession: AuthOperationContext["authSession"],
): (userId: string) => SignInAccountCheck {
  const signOutSignal = authSession.signOutSignal;
  return (userId) => {
    const accountSignal = authSession.profileSignal(userId);
    return Effect.suspend(() =>
      signOutSignal.aborted || authSession.hasLeftAccount(userId, accountSignal)
        ? Effect.fail(new AccountChangedError())
        : Effect.void,
    );
  };
}
