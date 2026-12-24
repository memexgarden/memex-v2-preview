import { Effect } from "effect";
import type { AuthUser } from "@app/common/features/auth/services/types";
import type { UserDoc } from "@app/common/features/users/types";
import { cacheRead, runCacheRead } from "@/features/core/utils/cache-read";
import { timeDashboardLoadEffect } from "@/features/core/utils/dashboard-load-benchmark";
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

export function readUserDocEffect(
  { userStorage, currentUser }: ReadUserDocContext,
  authUser: AuthUser,
): Effect.Effect<UserDoc | null, unknown> {
  return Effect.gen(function* () {
    const pageProfile =
      typeof userStorage.getPageUserProfile === "function"
        ? yield* cacheRead((signal) =>
            userStorage.getPageUserProfile(authUser.uid, { signal }),
          )
        : null;
    if (!pageProfile) {
      return yield* cacheRead(() => userStorage.getUser(authUser.uid));
    }
    if (pageProfile.userId !== authUser.uid) {
      return null;
    }
    return mapPageProfileToUserDoc({
      authUser,
      pageProfile,
      currentUser: currentUser.user,
    });
  }).pipe(timeDashboardLoadEffect("auth.user-doc:get-page-user-profile"));
}

export function readUserDoc(
  context: ReadUserDocContext,
  authUser: AuthUser,
): Promise<UserDoc | null> {
  return runCacheRead(readUserDocEffect(context, authUser));
}

export function waitForUserDocEffect(
  context: ReadUserDocContext,
  authUser: AuthUser,
  attempts = USER_DOC_RETRY_ATTEMPTS,
): Effect.Effect<UserDoc | null, unknown> {
  return Effect.gen(function* () {
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const user = yield* readUserDocEffect(context, authUser);
      if (user) {
        return user;
      }
      if (attempt < attempts - 1) {
        yield* Effect.sleep(USER_DOC_RETRY_INTERVAL_MS);
      }
    }
    return null;
  });
}

export function waitForUserDoc(
  context: ReadUserDocContext,
  authUser: AuthUser,
  attempts?: number,
): Promise<UserDoc | null> {
  return runCacheRead(waitForUserDocEffect(context, authUser, attempts));
}

export function isCachedCurrentUserStale(
  { userStorage, logger }: Pick<AuthOperationContext, "userStorage" | "logger">,
  authUser: AuthUser,
  user: UserDoc,
): Effect.Effect<boolean> {
  return Effect.gen(function* () {
    if (user.id !== authUser.uid) {
      return true;
    }
    if (typeof userStorage.getCurrentUserProfileVersion !== "function") {
      return true;
    }
    const version = yield* cacheRead((signal) =>
      userStorage.getCurrentUserProfileVersion(authUser.uid, { signal }),
    ).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          logger.warn(
            "Failed to check cached user profile freshness; refreshing profile",
            { error },
          );
          return null;
        }),
      ),
    );
    if (!version || version.userId !== authUser.uid) {
      return true;
    }
    return yield* cacheRead((signal) =>
      userStorage.getCurrentUserEntitlement(authUser.uid, { signal }),
    ).pipe(
      Effect.map(
        (currentEntitlements) =>
          !areUserEntitlementsEquivalent(
            user.entitlements ?? null,
            currentEntitlements,
          ) ||
          version.updated_at > user.updated_at ||
          version.betaChannel !== (user.betaChannel === true),
      ),
      Effect.catch((error) =>
        Effect.sync(() => {
          logger.warn(
            "Failed to check cached user entitlement freshness; refreshing profile",
            { error },
          );
          return true;
        }),
      ),
    );
  });
}
