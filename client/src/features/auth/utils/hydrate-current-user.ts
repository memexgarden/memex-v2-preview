import type { AuthUser } from "@app/common/features/auth/services/types";
import type { UserDoc } from "@app/common/features/users/types";
import { timeDashboardLoad } from "@/features/core/utils/dashboard-load-benchmark";
import {
  isDeletedAccountError,
  isRecentlyCreatedAuthUser,
  isWebAuthCallbackRoute,
} from "./auth-user-checks";
import type { AuthOperationContext } from "./operation-context";
import {
  isCachedCurrentUserStale,
  readUserDoc,
  waitForUserDoc,
} from "./read-user-doc";
import { redirectNewUser } from "./redirect-new-user";

export type HydrationContext = Pick<
  AuthOperationContext,
  | "auth"
  | "logger"
  | "userStorage"
  | "extensionBrowser"
  | "isWebApp"
  | "currentUser"
  | "userInitialization"
  | "events"
  | "callingTabId"
>;

/**
 * Loads the profile of the session, or takes the one that is still current.
 * Calls for the same session at the same moment share one run.
 */
export async function hydrateCurrentUser(
  context: HydrationContext,
  authUser: AuthUser | null,
): Promise<UserDoc | null> {
  const { currentUser } = context;
  const nextAuthUserId = authUser?.uid ?? null;
  const pendingHydration = currentUser.getPendingHydrationFor(nextAuthUserId);
  if (pendingHydration) {
    return pendingHydration;
  }
  if (currentUser.isHydratedFor(nextAuthUserId)) {
    if (
      !authUser ||
      !currentUser.user ||
      !(await isCachedCurrentUserStale(context, authUser, currentUser.user))
    ) {
      return currentUser.user;
    }
    currentUser.setHydratedAuthUserId(undefined);
  }
  const hydration = runHydration(context, authUser);
  currentUser.startHydration(nextAuthUserId, hydration);
  try {
    return await hydration;
  } finally {
    currentUser.endHydration(hydration);
  }
}

async function runHydration(
  context: HydrationContext,
  authUser: AuthUser | null,
): Promise<UserDoc | null> {
  const { auth, logger, isWebApp, currentUser, userInitialization, events } =
    context;
  const webSubscriptionProviderId =
    authUser &&
    isWebAuthCallbackRoute(isWebApp) &&
    (authUser.providerId === "chatgpt" ||
      authUser.providerId === "claude" ||
      authUser.providerId === "grok")
      ? authUser.providerId
      : null;
  if (authUser && webSubscriptionProviderId) {
    const session = await auth.refreshIdToken().catch(() => null);
    await userInitialization.initializeOnce({
      userId: authUser.uid,
      accessToken: session?.accessToken,
      providerId: webSubscriptionProviderId,
      providerToken: session?.providerToken,
    });
  }
  if (authUser) {
    const restoredUser = await currentUser.restore(authUser);
    if (
      restoredUser &&
      !(await isCachedCurrentUserStale(context, authUser, restoredUser))
    ) {
      currentUser.setHydratedAuthUserId(authUser.uid);
      events.emitDetached({
        type: "authStateChanged",
        user: restoredUser,
        hasAuthSession: true,
      });
      return restoredUser;
    }
  }
  let effectiveAuthUser = authUser;
  let user = authUser ? await readUserDoc(context, authUser) : null;

  // When auth session exists but user record doesn't (e.g. just after OAuth redirect),
  // wait for explicit initialization owners to finish and for storage replication.
  if (authUser && !user) {
    try {
      const pendingInitialization = userInitialization.getPending(authUser.uid);
      if (pendingInitialization) {
        await pendingInitialization;
      } else if (
        isWebAuthCallbackRoute(isWebApp) &&
        !webSubscriptionProviderId
      ) {
        const session = await auth.refreshIdToken().catch(() => null);
        await userInitialization.initializeOnce({
          userId: authUser.uid,
          accessToken: session?.accessToken,
        });
      }
      user = await timeDashboardLoad(
        "auth.handle-auth-user-update:wait-for-user-doc",
        () => waitForUserDoc(context, authUser),
      );
      if (!user) {
        const latestAuthUser = await auth.getCurrentUser();
        if (latestAuthUser?.uid !== authUser.uid) {
          effectiveAuthUser = latestAuthUser;
        }
      }
      if (user) {
        const isNewUser = isRecentlyCreatedAuthUser(authUser);
        await redirectNewUser(context, {
          isNewUser,
          tabId: context.callingTabId,
          user,
        });
      }
    } catch (e) {
      const clearedDeletedAccountSession =
        await clearDeletedAccountSessionIfNeeded(context, e).catch(
          (signOutError) => {
            logger.error("Failed to clear deleted-account auth session", {
              error: signOutError,
            });
            return false;
          },
        );
      if (clearedDeletedAccountSession) {
        effectiveAuthUser = null;
      }
      logger.error("Failed to initialize user for auth session", { error: e });
    }
  }
  currentUser.setUser(user);
  currentUser.setHydratedAuthUserId(
    user || effectiveAuthUser == null
      ? (effectiveAuthUser?.uid ?? null)
      : undefined,
  );
  await currentUser.persist();
  events.emitDetached({
    type: "authStateChanged",
    user,
    hasAuthSession: effectiveAuthUser != null,
  });
  return user;
}

async function clearDeletedAccountSessionIfNeeded(
  { auth, currentUser }: Pick<AuthOperationContext, "auth" | "currentUser">,
  error: unknown,
): Promise<boolean> {
  if (!isDeletedAccountError(error)) {
    return false;
  }
  await currentUser.clear();
  await auth.signOut();
  return true;
}
