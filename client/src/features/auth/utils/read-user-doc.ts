import type { AuthUser } from "@app/common/features/auth/services/types";
import type { UsageEntitlement } from "@app/common/features/entitlements/storage/types";
import type { UserDoc } from "@app/common/features/users/types";
import { timeDashboardLoad } from "@/features/core/utils/dashboard-load-benchmark";
import { sleep } from "@/features/core/utils/sleep";
import {
  areUserEntitlementsEquivalent,
  mapPageProfileToUserDoc,
} from "./current-user-profile";
import type { AuthOperationContext } from "./operation-context";

const USER_DOC_RETRY_ATTEMPTS = 8;
const USER_DOC_RETRY_INTERVAL_MS = 250;

type ReadUserDocContext = Pick<AuthOperationContext, "userStorage"> & {
  /** Read after the profile, because the user can change in the meantime. */
  currentUser: Pick<AuthOperationContext["currentUser"], "user">;
};

export async function readUserDoc(
  { userStorage, currentUser }: ReadUserDocContext,
  authUser: AuthUser,
  signal?: AbortSignal,
): Promise<UserDoc | null> {
  return timeDashboardLoad("auth.user-doc:get-page-user-profile", async () => {
    const pageProfile =
      typeof userStorage.getPageUserProfile === "function"
        ? await userStorage.getPageUserProfile(authUser.uid, { signal })
        : null;
    if (!pageProfile) {
      signal?.throwIfAborted();
      return userStorage.getUser(authUser.uid);
    }
    if (pageProfile.userId !== authUser.uid) {
      return null;
    }
    return mapPageProfileToUserDoc({
      authUser,
      pageProfile,
      currentUser: currentUser.user,
    });
  });
}

export async function waitForUserDoc(
  context: ReadUserDocContext,
  authUser: AuthUser,
  attempts = USER_DOC_RETRY_ATTEMPTS,
  signal?: AbortSignal,
): Promise<UserDoc | null> {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const user = await readUserDoc(context, authUser, signal);
    if (user) {
      return user;
    }
    if (attempt < attempts - 1) {
      await sleep(USER_DOC_RETRY_INTERVAL_MS);
      signal?.throwIfAborted();
    }
  }
  return null;
}

export async function isCachedCurrentUserStale(
  { userStorage, logger }: Pick<AuthOperationContext, "userStorage" | "logger">,
  authUser: AuthUser,
  user: UserDoc,
  signal?: AbortSignal,
): Promise<boolean> {
  if (user.id !== authUser.uid) {
    return true;
  }
  if (typeof userStorage.getCurrentUserProfileVersion !== "function") {
    return true;
  }
  let version: {
    userId: string;
    updated_at: number;
    betaChannel: boolean;
  } | null = null;
  try {
    version = await userStorage.getCurrentUserProfileVersion(authUser.uid, {
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    logger.warn(
      "Failed to check cached user profile freshness; refreshing profile",
      { error },
    );
    return true;
  }
  if (!version || version.userId !== authUser.uid) {
    return true;
  }
  let currentEntitlements: UsageEntitlement | null = null;
  try {
    currentEntitlements = await userStorage.getCurrentUserEntitlement(
      authUser.uid,
      { signal },
    );
  } catch (error) {
    if (signal?.aborted) throw error;
    logger.warn(
      "Failed to check cached user entitlement freshness; refreshing profile",
      { error },
    );
    return true;
  }
  if (
    !areUserEntitlementsEquivalent(
      user.entitlements ?? null,
      currentEntitlements,
    )
  ) {
    return true;
  }
  return (
    version.updated_at > user.updated_at ||
    version.betaChannel !== (user.betaChannel === true)
  );
}
