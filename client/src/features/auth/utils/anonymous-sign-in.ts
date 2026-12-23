import type { ResolveSharedInviteOutput } from "@app/common/features/sharing/types";
import type { UserDoc } from "@app/common/features/users/types";
import { commitCurrentUser } from "./commit-current-user";
import { getCurrentUser } from "./get-current-user";
import {
  hydrateCurrentUser,
  type HydrationContext,
} from "./hydrate-current-user";
import { readUserDoc, waitForUserDoc } from "./read-user-doc";
import { withUserHydrationTimeout } from "./user-hydration-timeout";

/** Takes the session that is there, or starts an anonymous one. */
export async function ensureAnonymousUser(
  context: HydrationContext,
): Promise<UserDoc | null> {
  const { auth, userInitialization } = context;
  const existingAuthUser = await auth.getCurrentUser();
  if (existingAuthUser) {
    const existingUser = await getCurrentUser(context, false);
    if (existingUser) {
      if (existingAuthUser.isAnonymous) {
        const session = await auth.refreshIdToken().catch(() => null);
        await userInitialization.initializeOnce({
          userId: existingAuthUser.uid,
          accessToken: session?.accessToken,
        });
      }
      return existingUser;
    }
    const session = await auth.refreshIdToken().catch(() => null);
    await userInitialization.initializeOnce({
      userId: existingAuthUser.uid,
      accessToken: session?.accessToken,
    });
    const initializedUser = await waitForUserDoc(context, existingAuthUser);
    if (initializedUser) {
      await commitCurrentUser(context, {
        user: initializedUser,
        authUserId: existingAuthUser.uid,
      });
    }
    return initializedUser;
  }
  const authUser = await auth.signInAnonymously();
  const session = await auth.refreshIdToken().catch(() => null);
  await userInitialization.initializeOnce({
    userId: authUser.uid,
    accessToken: session?.accessToken,
  });
  const user =
    (await readUserDoc(context, authUser)) ??
    (await waitForUserDoc(context, authUser));
  await commitCurrentUser(context, {
    user,
    authUserId: authUser.uid,
  });
  return user;
}

export async function ensureAnonymousUserForSharedInvite(
  context: HydrationContext,
  params: { key: string },
): Promise<{
  user: UserDoc | null;
  sharedInvite: ResolveSharedInviteOutput;
}> {
  const { auth, logger, currentUser, userInitialization, events } = context;
  const sharedInviteKey = params.key.trim();
  if (!sharedInviteKey) {
    throw new Error("Shared invite key is required");
  }
  const existingAuthUser = await auth.getCurrentUser();
  const authUser = existingAuthUser ?? (await auth.signInAnonymously());
  const session = await auth.refreshIdToken().catch(() => null);
  const initialized = await userInitialization.initializeOnce({
    userId: authUser.uid,
    accessToken: session?.accessToken,
    sharedInviteKey,
  });
  if (!initialized.sharedInvite) {
    throw new Error("Shared invite could not be opened");
  }
  const user = currentUser.user?.id === authUser.uid ? currentUser.user : null;
  events.emitDetached({
    type: "authStateChanged",
    user,
    hasAuthSession: true,
  });
  void withUserHydrationTimeout(
    hydrateCurrentUser(context, authUser),
    "Shared invite anonymous user hydration",
  ).catch((error) => {
    logger.error("Failed to hydrate anonymous shared invite user", { error });
  });
  return {
    user,
    sharedInvite: initialized.sharedInvite,
  };
}
