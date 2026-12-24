import { Effect } from "effect";
import type { ResolveSharedInviteOutput } from "@app/common/features/sharing/types";
import type { UserDoc } from "@app/common/features/users/types";
import { commitCurrentUserEffect } from "./commit-current-user";
import { getCurrentUser } from "./get-current-user";
import {
  hydrateCurrentUser,
  type HydrationContext,
} from "./hydrate-current-user";
import { readUserDocEffect, waitForUserDocEffect } from "./read-user-doc";
import { watchSignIn } from "./require-sign-in-account";
import { withUserHydrationTimeoutEffect } from "./user-hydration-timeout";

const call = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (error) => error });

/**
 * Takes the session that is there, or starts an anonymous one. Fails when the
 * session of another account or a sign-out comes before the last step.
 */
export function ensureAnonymousUser(
  context: HydrationContext,
): Effect.Effect<UserDoc | null, unknown> {
  const { auth, authSession, userInitialization } = context;
  return Effect.gen(function* () {
    const requireAccountOf = watchSignIn(authSession);
    const existingAuthUser = yield* call(() => auth.getCurrentUser());
    const authUser =
      existingAuthUser ?? (yield* call(() => auth.signInAnonymously()));
    const requireSameAccount = requireAccountOf(authUser.uid);
    const existingUser = existingAuthUser
      ? yield* call(() => getCurrentUser(context, false))
      : null;
    // The read follows the session, also to an account that signed in later.
    if (
      existingUser &&
      (!authUser.isAnonymous || existingUser.id !== authUser.uid)
    ) {
      return existingUser;
    }
    const session = yield* call(() => auth.refreshIdToken().catch(() => null));
    yield* requireSameAccount;
    yield* call(() =>
      userInitialization.initializeOnce({
        userId: authUser.uid,
        accessToken: session?.accessToken,
      }),
    );
    yield* requireSameAccount;
    if (existingUser) return existingUser;
    const user =
      (existingAuthUser ? null : yield* readUserDocEffect(context, authUser)) ??
      (yield* waitForUserDocEffect(context, authUser));
    yield* requireSameAccount;
    if (user || !existingAuthUser) {
      yield* commitCurrentUserEffect(context, {
        user,
        authUserId: authUser.uid,
        signal: authSession.profileSignal(authUser.uid),
      });
      yield* requireSameAccount;
    }
    return user;
  });
}

export function ensureAnonymousUserForSharedInvite(
  context: HydrationContext,
  params: { key: string },
): Effect.Effect<
  { user: UserDoc | null; sharedInvite: ResolveSharedInviteOutput },
  unknown
> {
  const { auth, authSession, logger, currentUser, userInitialization, events } =
    context;
  return Effect.gen(function* () {
    const sharedInviteKey = params.key.trim();
    if (!sharedInviteKey) {
      return yield* Effect.fail(new Error("Shared invite key is required"));
    }
    const requireAccountOf = watchSignIn(authSession);
    const authUser =
      (yield* call(() => auth.getCurrentUser())) ??
      (yield* call(() => auth.signInAnonymously()));
    const requireSameAccount = requireAccountOf(authUser.uid);
    const session = yield* call(() => auth.refreshIdToken().catch(() => null));
    yield* requireSameAccount;
    const { sharedInvite } = yield* call(() =>
      userInitialization.initializeOnce({
        userId: authUser.uid,
        accessToken: session?.accessToken,
        sharedInviteKey,
      }),
    );
    yield* requireSameAccount;
    if (!sharedInvite) {
      return yield* Effect.fail(new Error("Shared invite could not be opened"));
    }
    const user =
      currentUser.user?.id === authUser.uid ? currentUser.user : null;
    events.emitDetached({
      type: "authStateChanged",
      user,
      hasAuthSession: true,
    });
    // The invite opens at once; its page takes the profile from the event.
    yield* withUserHydrationTimeoutEffect(
      call(() => hydrateCurrentUser(context, authUser)),
      "Shared invite anonymous user hydration",
    ).pipe(
      Effect.catch((error) =>
        Effect.sync(() =>
          logger.error("Failed to hydrate anonymous shared invite user", {
            error,
          }),
        ),
      ),
      Effect.forkDetach({ startImmediately: true }),
    );
    return { user, sharedInvite };
  });
}
