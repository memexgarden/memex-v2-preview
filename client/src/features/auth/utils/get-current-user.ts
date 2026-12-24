import { Effect } from "effect";
import type { AuthUser } from "@app/common/features/auth/services/types";
import type { UserDoc } from "@app/common/features/users/types";
import { cacheRead } from "@/features/core/utils/cache-read";
import { getMemexUrl } from "@/features/core/utils/memex-url-utils";
import { awaitAccountChange } from "./await-account-change";
import { commitCurrentUserEffect } from "./commit-current-user";
import {
  hydrateCurrentUser,
  type HydrationContext,
} from "./hydrate-current-user";
import type { AuthOperationContext } from "./operation-context";
import { isCachedCurrentUserStale, readUserDocEffect } from "./read-user-doc";
import { withUserHydrationTimeoutEffect } from "./user-hydration-timeout";

type GetCurrentUserOptions = {
  refreshIfStale?: boolean;
};

const call = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (error) => error });

export function getCurrentUser(
  context: HydrationContext,
  openIfNotLoggedIn = false,
  options: GetCurrentUserOptions = {},
): Promise<UserDoc | null> {
  return Effect.runPromise(
    getCurrentUserEffect(context, openIfNotLoggedIn, options),
  );
}

function getCurrentUserEffect(
  context: HydrationContext,
  openIfNotLoggedIn: boolean,
  options: GetCurrentUserOptions,
): Effect.Effect<UserDoc | null, unknown> {
  const { auth, authSession, currentUser } = context;
  return Effect.gen(function* () {
    const authUser = yield* call(() => auth.getCurrentUser());
    if (!authUser) {
      yield* clearSignedOutUser(context, openIfNotLoggedIn);
      return null;
    }
    const pendingHydration = currentUser.getPendingHydrationFor(authUser.uid);
    if (pendingHydration) {
      const hydratedUser = yield* withUserHydrationTimeoutEffect(
        call(() => pendingHydration),
        "Auth current user hydration",
      );
      if (hydratedUser?.id === authUser.uid) {
        return hydratedUser;
      }
      if (currentUser.user && currentUser.user.id === authUser.uid) {
        return currentUser.user;
      }
      return null;
    }
    const shouldRevalidateCachedUser = options.refreshIfStale !== false;
    if (currentUser.user && currentUser.user.id === authUser.uid) {
      if (shouldRevalidateCachedUser) {
        revalidateInBackground(context, authUser, currentUser.user);
      }
      return currentUser.user;
    }
    const signal = authSession.profileSignal(authUser.uid);
    const restoredUser = yield* currentUser.restore(authUser, signal);
    if (signal.aborted) {
      return authSession.authUser === undefined
        ? yield* Effect.fail(signal.reason)
        : yield* getCurrentUserEffect(context, openIfNotLoggedIn, options);
    }
    if (restoredUser) {
      if (shouldRevalidateCachedUser) {
        revalidateInBackground(context, authUser, restoredUser);
      }
      return restoredUser;
    }
    currentUser.setHydratedAuthUserId(undefined);
    const user = yield* withUserHydrationTimeoutEffect(
      call(() => hydrateCurrentUser(context, authUser)),
      "Auth current user hydration",
    );
    return user?.id === authUser.uid ? user : null;
  });
}

/** Reads the profile again, also when the one in memory can be current. */
export function refreshCurrentUser(
  context: HydrationContext,
  openIfNotLoggedIn = false,
): Promise<UserDoc | null> {
  return Effect.runPromise(
    refreshCurrentUserEffect(context, openIfNotLoggedIn),
  );
}

function refreshCurrentUserEffect(
  context: HydrationContext,
  openIfNotLoggedIn: boolean,
): Effect.Effect<UserDoc | null, unknown> {
  const { auth, authSession, currentUser } = context;
  return Effect.gen(function* () {
    const authUser = yield* call(() => auth.getCurrentUser());
    if (!authUser) {
      yield* clearSignedOutUser(context, openIfNotLoggedIn);
      return null;
    }
    const signal = authSession.profileSignal(authUser.uid);
    const user = yield* Effect.raceFirst(
      withUserHydrationTimeoutEffect(
        readUserDocEffect(context, authUser),
        "Auth user profile refresh",
      ).pipe(
        Effect.catch((error) =>
          signal.aborted ? Effect.succeed(null) : Effect.fail(error),
        ),
      ),
      awaitAccountChange(signal).pipe(Effect.as(null)),
    );
    if (signal.aborted) {
      return authSession.authUser === undefined
        ? yield* Effect.fail(signal.reason)
        : yield* refreshCurrentUserEffect(context, openIfNotLoggedIn);
    }
    if (user) {
      currentUser.setUser(user);
      currentUser.setHydratedAuthUserId(authUser.uid);
      yield* call(() => currentUser.persist());
      return user;
    }
    yield* withUserHydrationTimeoutEffect(
      call(() => hydrateCurrentUser(context, authUser)),
      "Auth user refresh hydration",
    );
    return currentUser.user?.id === authUser.uid ? currentUser.user : null;
  });
}

/** Loads the profile of the session; null when it belongs to another user. */
export function hydrateCurrentUserProfile(
  context: HydrationContext & Pick<AuthOperationContext, "getCurrentAuthUser">,
): Effect.Effect<UserDoc | null, unknown> {
  return Effect.gen(function* () {
    const authUser = yield* call(() => context.getCurrentAuthUser());
    const user = yield* withUserHydrationTimeoutEffect(
      call(() => hydrateCurrentUser(context, authUser)),
      "Auth current user profile hydration",
    );
    return authUser && user?.id !== authUser.uid ? null : user;
  });
}

export function readCurrentUserMemexHandle({
  userStorage,
  getCurrentAuthUser,
}: Pick<
  AuthOperationContext,
  "userStorage" | "getCurrentAuthUser"
>): Effect.Effect<
  { userId: string; memexHandle: string | null } | null,
  unknown
> {
  return Effect.gen(function* () {
    const authUser = yield* cacheRead(() => getCurrentAuthUser());
    if (!authUser) return null;
    const result = yield* cacheRead((signal) =>
      userStorage.getCurrentUserMemexHandle(authUser.uid, { signal }),
    );
    return result?.userId === authUser.uid ? result : null;
  });
}

/** The user in memory, after the profile read that runs now. */
export function getCachedCurrentUser({
  currentUser,
}: Pick<AuthOperationContext, "currentUser">): Effect.Effect<
  UserDoc | null,
  unknown
> {
  return Effect.suspend(() => {
    const { pendingHydration, user } = currentUser;
    if (pendingHydration == null) return Effect.succeed(user);
    return withUserHydrationTimeoutEffect(
      call(() => pendingHydration),
      "Auth cached current user hydration",
    );
  });
}

function clearSignedOutUser(
  {
    currentUser,
    extensionBrowser,
  }: Pick<AuthOperationContext, "currentUser" | "extensionBrowser">,
  openSignIn: boolean,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    yield* call(() => currentUser.clear());
    if (openSignIn && extensionBrowser.hasTabMethod("create")) {
      yield* call(() =>
        extensionBrowser.createTab({ url: getMemexUrl("/auth") }),
      );
    }
  });
}

function revalidateInBackground(
  context: Pick<
    AuthOperationContext,
    "auth" | "authSession" | "logger" | "userStorage" | "currentUser" | "events"
  >,
  authUser: AuthUser,
  cachedUser: UserDoc,
): void {
  const { auth, authSession, logger, currentUser } = context;
  if (currentUser.isRevalidating(authUser.uid)) {
    return;
  }
  const signal = authSession.profileSignal(authUser.uid);
  const revalidation = Effect.runPromise(
    Effect.gen(function* () {
      const isStale = yield* isCachedCurrentUserStale(
        context,
        authUser,
        cachedUser,
      );
      if (!isStale) {
        return;
      }
      const freshUser = yield* readUserDocEffect(context, authUser);
      if (!freshUser || freshUser.id !== authUser.uid) {
        return;
      }
      const currentAuthUser = yield* call(() => auth.getCurrentUser());
      if (currentAuthUser?.uid !== authUser.uid) {
        return;
      }
      yield* commitCurrentUserEffect(context, { user: freshUser, signal });
    }),
  );
  currentUser.startRevalidation(authUser.uid, revalidation);
  void revalidation
    .catch((error) => {
      logger.warn("Failed to revalidate cached current user profile", {
        error,
      });
    })
    .finally(() => currentUser.endRevalidation(revalidation));
}
