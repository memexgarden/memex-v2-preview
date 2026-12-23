import { Effect } from "effect";
import type { CurrentUserBootResult } from "../logic/types";
import { isWebAuthCallbackRoute } from "./auth-user-checks";
import { commitCurrentUserEffect } from "./commit-current-user";
import { mapPageProfileToUserDoc } from "./current-user-profile";
import type { AuthOperationContext } from "./operation-context";
import { withUserHydrationTimeout } from "./user-hydration-timeout";

/**
 * Confirms the session and reads the user's profile, public profile and
 * library resources in one call. Callers of getCachedCurrentUser wait for
 * it instead of starting their own profile reads. Returns null when there
 * is no session, on the auth callback route, or when the user has no
 * profile yet; a failed read is thrown to the caller.
 */
export async function hydrateCurrentUserBootBundle(
  context: Pick<
    AuthOperationContext,
    | "authSession"
    | "userStorage"
    | "isWebApp"
    | "currentUser"
    | "events"
    | "getCurrentAuthUser"
  >,
): Promise<CurrentUserBootResult | null> {
  const {
    authSession,
    userStorage,
    isWebApp,
    currentUser,
    getCurrentAuthUser,
  } = context;
  const authUser = await getCurrentAuthUser();
  if (!authUser || isWebAuthCallbackRoute(isWebApp)) {
    return null;
  }

  const signal = authSession.profileSignal(authUser.uid);
  const call = <A>(work: () => Promise<A>) =>
    Effect.tryPromise({ try: work, catch: (error) => error });
  // Cleanup leaves the session unknown; the caller must not read a sign-out.
  const endOldRead = Effect.suspend(() =>
    authSession.authUser === undefined
      ? Effect.fail(signal.reason)
      : Effect.succeed(null),
  );
  const bootRead = Effect.runPromise(
    Effect.gen(function* () {
      yield* currentUser.restore(authUser, signal);
      if (signal.aborted) return yield* endOldRead;
      const previousUser = currentUser.user;
      const bundle = yield* call(() => userStorage.getCurrentUserBootBundle());
      const latestAuthUser = yield* call(() => getCurrentAuthUser());
      if (signal.aborted) return yield* endOldRead;
      if (
        latestAuthUser?.uid !== authUser.uid ||
        bundle.userId !== authUser.uid ||
        !bundle.profile
      ) {
        return null;
      }
      const user = mapPageProfileToUserDoc({
        authUser,
        pageProfile: bundle.profile,
        currentUser: currentUser.user,
      });
      if (JSON.stringify(previousUser) === JSON.stringify(user)) {
        currentUser.setUser(user);
      } else {
        yield* commitCurrentUserEffect(context, { user, signal });
        if (signal.aborted) return yield* endOldRead;
      }
      return {
        user,
        publicProfile: bundle.publicProfile,
        libraryResources: bundle.libraryResources,
      } satisfies CurrentUserBootResult;
    }),
  );

  const hydration = bootRead.then((result) =>
    result ? result.user : currentUser.user,
  );
  currentUser.startHydration(authUser.uid, hydration);
  try {
    return await withUserHydrationTimeout(
      bootRead,
      "Auth current user boot bundle",
    );
  } finally {
    void hydration
      .catch(() => undefined)
      .finally(() => currentUser.endHydration(hydration));
  }
}
