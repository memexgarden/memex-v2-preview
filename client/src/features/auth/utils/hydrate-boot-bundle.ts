import type { CurrentUserBootResult } from "../logic/types";
import { isWebAuthCallbackRoute } from "./auth-user-checks";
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
export async function hydrateCurrentUserBootBundle({
  userStorage,
  isWebApp,
  currentUser,
  events,
  getCurrentAuthUser,
}: Pick<
  AuthOperationContext,
  "userStorage" | "isWebApp" | "currentUser" | "events" | "getCurrentAuthUser"
>): Promise<CurrentUserBootResult | null> {
  const authUser = await getCurrentAuthUser();
  if (!authUser || isWebAuthCallbackRoute(isWebApp)) {
    return null;
  }

  const bootRead = (async (): Promise<CurrentUserBootResult | null> => {
    await currentUser.restore(authUser);
    const previousUser = currentUser.user;
    const bundle = await userStorage.getCurrentUserBootBundle();
    const latestAuthUser = await getCurrentAuthUser();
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
    currentUser.setUser(user);
    if (JSON.stringify(previousUser) !== JSON.stringify(user)) {
      await currentUser.persist();
      events.emitDetached({
        type: "authStateChanged",
        user,
        hasAuthSession: true,
      });
    }
    return {
      user,
      publicProfile: bundle.publicProfile,
      libraryResources: bundle.libraryResources,
    };
  })();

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
