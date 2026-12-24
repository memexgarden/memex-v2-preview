import { Effect } from "effect";
import type { UserDoc } from "@app/common/features/users/types";
import type { AuthOperationContext } from "./operation-context";
import { readUserDocEffect } from "./read-user-doc";

const call = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (error) => error });

/** The mark on the server counts, also when this device cannot store it. */
export function markCurrentUserFeaturebaseSignedUp(
  context: Pick<
    AuthOperationContext,
    "auth" | "authSession" | "userStorage" | "currentUser" | "events" | "logger"
  >,
): Effect.Effect<UserDoc | null, unknown> {
  const { auth, authSession, userStorage, currentUser, events, logger } =
    context;
  return Effect.gen(function* () {
    const authUser = yield* call(() => auth.getCurrentUser());
    if (!authUser) {
      return yield* Effect.fail(new Error("Unauthorized"));
    }
    const signal = authSession.profileSignal(authUser.uid);
    yield* call(() =>
      userStorage.updateUser(authUser.uid, { featurebaseSignedUp: true }),
    );
    const user = yield* readUserDocEffect(context, authUser);
    // Another account that took the session keeps its own profile.
    if (!user || signal.aborted) return null;
    currentUser.setUser(user);
    yield* call(() => currentUser.persist()).pipe(
      Effect.catch((error) =>
        Effect.sync(() =>
          logger.error("Failed to store the current user on this device", {
            error,
          }),
        ),
      ),
    );
    if (signal.aborted) return null;
    events.emitDetached({
      type: "authStateChanged",
      user,
      hasAuthSession: true,
    });
    return user;
  });
}
