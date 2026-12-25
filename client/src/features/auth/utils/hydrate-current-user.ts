import { Effect } from "effect";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import type { AuthUser } from "@app/common/features/auth/services/types";
import type { UserDoc } from "@app/common/features/users/types";
import { timeDashboardLoadEffect } from "@/features/core/utils/dashboard-load-benchmark";
import {
  isDeletedAccountError,
  isRecentlyCreatedAuthUser,
  isWebAuthCallbackRoute,
} from "./auth-user-checks";
import type { AuthOperationContext } from "./operation-context";
import {
  isCachedCurrentUserStale,
  readUserDocEffect,
  waitForUserDocEffect,
} from "./read-user-doc";
import { redirectNewUser } from "./redirect-new-user";

export type HydrationContext = Pick<
  AuthOperationContext,
  | "auth"
  | "authSession"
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
  const { currentUser, authSession } = context;
  const nextAuthUserId = authUser?.uid ?? null;
  const signal = authSession.profileSignal(nextAuthUserId);
  const pendingHydration = currentUser.getPendingHydrationFor(nextAuthUserId);
  if (pendingHydration) {
    return pendingHydration;
  }
  const hydration = runRpcRead(
    runHydration(context, authUser, signal),
    signal,
  ).catch((error) => {
    // Cleanup leaves the session unknown; the caller must not read a sign-out.
    if (signal.aborted && authSession.authUser !== undefined) return null;
    throw error;
  });
  currentUser.startHydration(nextAuthUserId, hydration);
  const release = () => currentUser.endHydration(hydration);
  signal.addEventListener("abort", release, { once: true });
  try {
    return await hydration;
  } finally {
    signal.removeEventListener("abort", release);
    release();
  }
}

const call = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (error) => error });

function runHydration(
  context: HydrationContext,
  authUser: AuthUser | null,
  signal: AbortSignal,
): Effect.Effect<UserDoc | null, unknown> {
  const {
    auth,
    authSession,
    logger,
    isWebApp,
    currentUser,
    userInitialization,
    events,
  } = context;
  return Effect.gen(function* () {
    if (currentUser.isHydratedFor(authUser?.uid ?? null)) {
      const cached = currentUser.user;
      if (
        !authUser ||
        !cached ||
        !(yield* isCachedCurrentUserStale(context, authUser, cached))
      ) {
        return cached;
      }
      currentUser.setHydratedAuthUserId(undefined);
    }
    const webSubscriptionProviderId =
      authUser &&
      isWebAuthCallbackRoute(isWebApp) &&
      (authUser.providerId === "chatgpt" ||
        authUser.providerId === "claude" ||
        authUser.providerId === "grok")
        ? authUser.providerId
        : null;
    if (authUser && webSubscriptionProviderId) {
      const session = yield* call(() =>
        auth.refreshIdToken().catch(() => null),
      );
      yield* call(() =>
        userInitialization.initializeOnce({
          userId: authUser.uid,
          accessToken: session?.accessToken,
          providerId: webSubscriptionProviderId,
          providerToken: session?.providerToken,
        }),
      );
    }
    if (authUser) {
      const stored = yield* call(() =>
        currentUser.readStoredUser().catch(() => null),
      );
      const restoredUser = stored?.id === authUser.uid ? stored : null;
      if (restoredUser) currentUser.setUser(restoredUser);
      if (
        restoredUser &&
        !(yield* isCachedCurrentUserStale(context, authUser, restoredUser))
      ) {
        if (signal.aborted) return null;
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
    let user = authUser ? yield* readUserDocEffect(context, authUser) : null;

    if (authUser && !user) {
      const clearedDeletedAccount = yield* Effect.gen(function* () {
        const pending = userInitialization.getPending(authUser.uid);
        if (pending) {
          yield* call(() => pending);
        } else if (
          isWebAuthCallbackRoute(isWebApp) &&
          !webSubscriptionProviderId
        ) {
          const session = yield* call(() =>
            auth.refreshIdToken().catch(() => null),
          );
          yield* call(() =>
            userInitialization.initializeOnce({
              userId: authUser.uid,
              accessToken: session?.accessToken,
            }),
          );
        }
        const profile = yield* waitForUserDocEffect(context, authUser).pipe(
          timeDashboardLoadEffect(
            "auth.handle-auth-user-update:wait-for-user-doc",
          ),
        );
        if (!profile) {
          const latest = yield* call(() => auth.getCurrentUser());
          if (latest?.uid !== authUser.uid) effectiveAuthUser = latest;
        } else {
          user = profile;
          yield* call(() =>
            redirectNewUser(context, {
              isNewUser: isRecentlyCreatedAuthUser(authUser),
              tabId: context.callingTabId,
              user: profile,
            }),
          );
        }
      }).pipe(
        // The sign-out event of the deleted account interrupts this load.
        Effect.catch((error) =>
          Effect.gen(function* () {
            const cleared = yield* clearDeletedAccountSessionIfNeeded(
              context,
              error,
              authUser,
            ).pipe(
              Effect.catch((signOutError) =>
                Effect.sync(() => {
                  logger.error("Failed to clear deleted-account auth session", {
                    error: signOutError,
                  });
                  return false;
                }),
              ),
            );
            logger.error("Failed to initialize user for auth session", {
              error,
            });
            const sessionUserId = authSession.authUser?.uid ?? authUser.uid;
            if (cleared && sessionUserId === authUser.uid) {
              yield* endDeletedAccountSession(context, authUser);
            }
            return cleared;
          }).pipe(Effect.uninterruptible),
        ),
      );
      if (clearedDeletedAccount) return null;
    }
    yield* storeSessionProfile(currentUser, user, effectiveAuthUser);
    if (signal.aborted) return null;
    events.emitDetached({
      type: "authStateChanged",
      user,
      hasAuthSession: effectiveAuthUser != null,
    });
    return user;
  });
}

function storeSessionProfile(
  currentUser: HydrationContext["currentUser"],
  user: UserDoc | null,
  sessionUser: AuthUser | null,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    currentUser.setUser(user);
    currentUser.setHydratedAuthUserId(
      user || sessionUser == null ? (sessionUser?.uid ?? null) : undefined,
    );
    yield* call(() => currentUser.persist());
  });
}

/**
 * The end of a sign-out that removed a deleted account. It follows no signal,
 * because that sign-out itself aborts the signal of the profile load.
 */
function endDeletedAccountSession(
  {
    authSession,
    currentUser,
    events,
  }: Pick<HydrationContext, "authSession" | "currentUser" | "events">,
  deletedUser: AuthUser,
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    yield* storeSessionProfile(currentUser, null, null);
    const { authUser, isSignedOut } = authSession;
    // The auth listener announces the sign-out when it hears of it first.
    if (isSignedOut || (authUser && authUser.uid !== deletedUser.uid)) return;
    if (authUser !== undefined) authSession.setAuthUser(null);
    events.emitDetached({
      type: "authStateChanged",
      user: null,
      hasAuthSession: false,
    });
  });
}

function clearDeletedAccountSessionIfNeeded(
  { auth, currentUser }: Pick<AuthOperationContext, "auth" | "currentUser">,
  error: unknown,
  deletedUser: AuthUser,
): Effect.Effect<boolean, unknown> {
  return Effect.gen(function* () {
    if (!isDeletedAccountError(error)) {
      return false;
    }
    yield* call(() => currentUser.clear());
    // The sign-out would end the session of an account that signed in meanwhile.
    // The service also knows a session from another tab or after cleanup.
    const sessionUser = yield* call(() => auth.getCurrentUser());
    if (sessionUser && sessionUser.uid !== deletedUser.uid) return false;
    yield* call(() => auth.signOut());
    return true;
  });
}
