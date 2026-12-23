import { Effect } from "effect";
import type { AuthUser } from "@app/common/features/auth/services/types";
import type { UserDoc } from "@app/common/features/users/types";
import { cacheRead } from "@/features/core/utils/cache-read";
import { getMemexUrl } from "@/features/core/utils/memex-url-utils";
import { awaitAccountChange } from "./await-account-change";
import { commitCurrentUser } from "./commit-current-user";
import {
  hydrateCurrentUser,
  type HydrationContext,
} from "./hydrate-current-user";
import type { AuthOperationContext } from "./operation-context";
import { isCachedCurrentUserStale, readUserDoc } from "./read-user-doc";
import {
  withUserHydrationTimeout,
  withUserHydrationTimeoutEffect,
} from "./user-hydration-timeout";

export async function getCurrentUser(
  context: HydrationContext,
  openIfNotLoggedIn = false,
  options: {
    refreshIfStale?: boolean;
  } = {},
): Promise<UserDoc | null> {
  const { auth, currentUser } = context;
  const authUser = await auth.getCurrentUser();
  if (!authUser) {
    await clearSignedOutUser(context, openIfNotLoggedIn);
    return null;
  }
  const pendingHydration = currentUser.getPendingHydrationFor(authUser.uid);
  if (pendingHydration) {
    const hydratedUser = await withUserHydrationTimeout(
      pendingHydration,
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
  const restoredUser = await currentUser.restore(authUser);
  if (restoredUser) {
    if (shouldRevalidateCachedUser) {
      revalidateInBackground(context, authUser, restoredUser);
    }
    return restoredUser;
  }
  currentUser.setHydratedAuthUserId(undefined);
  const user = await withUserHydrationTimeout(
    hydrateCurrentUser(context, authUser),
    "Auth current user hydration",
  );
  if (user?.id === authUser.uid) {
    return user;
  }
  return null;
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
  const call = <A>(work: (signal: AbortSignal) => Promise<A>) =>
    Effect.tryPromise({ try: work, catch: (error) => error });
  return Effect.gen(function* () {
    const authUser = yield* call(() => auth.getCurrentUser());
    if (!authUser) {
      yield* call(() => clearSignedOutUser(context, openIfNotLoggedIn));
      return null;
    }
    const signal = authSession.profileSignal(authUser.uid);
    const user = yield* Effect.raceFirst(
      withUserHydrationTimeoutEffect(
        call((readSignal) => readUserDoc(context, authUser, readSignal)),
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
export async function hydrateCurrentUserProfile(
  context: HydrationContext & Pick<AuthOperationContext, "getCurrentAuthUser">,
): Promise<UserDoc | null> {
  const authUser = await context.getCurrentAuthUser();
  const user = await withUserHydrationTimeout(
    hydrateCurrentUser(context, authUser),
    "Auth current user profile hydration",
  );
  if (authUser && user?.id !== authUser.uid) {
    return null;
  }
  return user;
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
export async function getCachedCurrentUser({
  currentUser,
}: Pick<AuthOperationContext, "currentUser">): Promise<UserDoc | null> {
  const { pendingHydration, user } = currentUser;
  if (pendingHydration != null) {
    return withUserHydrationTimeout(
      pendingHydration,
      "Auth cached current user hydration",
    );
  }
  return user;
}

async function clearSignedOutUser(
  {
    currentUser,
    extensionBrowser,
  }: Pick<AuthOperationContext, "currentUser" | "extensionBrowser">,
  openSignIn: boolean,
): Promise<void> {
  await currentUser.clear();
  if (openSignIn && extensionBrowser.hasTabMethod("create")) {
    await extensionBrowser.createTab({
      url: getMemexUrl("/auth"),
    });
  }
}

function revalidateInBackground(
  context: Pick<
    AuthOperationContext,
    "auth" | "logger" | "userStorage" | "currentUser" | "events"
  >,
  authUser: AuthUser,
  cachedUser: UserDoc,
): void {
  const { auth, logger, currentUser } = context;
  if (currentUser.isRevalidating(authUser.uid)) {
    return;
  }
  const revalidation = (async () => {
    const isStale = await isCachedCurrentUserStale(
      context,
      authUser,
      cachedUser,
    );
    if (!isStale) {
      return;
    }
    const freshUser = await readUserDoc(context, authUser);
    if (!freshUser || freshUser.id !== authUser.uid) {
      return;
    }
    const currentAuthUser = await auth.getCurrentUser();
    if (currentAuthUser?.uid !== authUser.uid) {
      return;
    }
    await commitCurrentUser(context, { user: freshUser });
  })();
  currentUser.startRevalidation(authUser.uid, revalidation);
  void revalidation
    .catch((error) => {
      logger.warn("Failed to revalidate cached current user profile", {
        error,
      });
    })
    .finally(() => currentUser.endRevalidation(revalidation));
}
