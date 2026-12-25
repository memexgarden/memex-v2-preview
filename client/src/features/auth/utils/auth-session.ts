import { Effect } from "effect";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { AuthUser } from "@app/common/features/auth/services/types";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import {
  getDashboardLoadBenchmark,
  timeDashboardLoad,
} from "@/features/core/utils/dashboard-load-benchmark";
import {
  setupExtensionSessionLink,
  type ExtensionSessionLinkSetupContext,
} from "./extension-session-link";
import {
  getExtensionSessionLinkSide,
  type ExtensionSessionLinkSideDeps,
} from "./extension-session-link-side";
import {
  hydrateCurrentUser,
  type HydrationContext,
} from "./hydrate-current-user";
import { awaitAccountChange } from "./await-account-change";
import type { AuthOperationContext } from "./operation-context";

type AuthUserReadContext = ExtensionSessionLinkSideDeps &
  Pick<AuthOperationContext, "auth" | "authSession">;

/**
 * Starts the sign-in link and the auth listener, then reads the first auth
 * user. The profile loads later, on request.
 */
export function startAuthSession(
  context: ExtensionSessionLinkSetupContext &
    Pick<AuthOperationContext, "authSession"> & {
      signal: AbortSignal;
    },
): Effect.Effect<void> {
  const { logger, authSession, currentUser, events, signal } = context;
  const clearProfile = Effect.tryPromise({
    try: () => currentUser.clear(),
    catch: (error) => error,
  }).pipe(Effect.catch((error) => reportFailedStore(logger, error)));
  return Effect.gen(function* () {
    if (context.disableExtensionAuthSync) {
      context.setSyncState("success");
      authSession.setInitialLinkRun(Promise.resolve());
    } else {
      const linkRun = timeDashboardLoad(
        "auth.initialize:setup-extension-session-link",
        () => setupExtensionSessionLink(context),
      );
      authSession.setInitialLinkRun(linkRun);
      // Captured in the run; waitForSync callers still see it.
      linkRun.catch(() => undefined);
    }
    const readSignal = combineSignals(signal, authSession.accountSignal);
    context.registerCleanup(listenForAuthChanges(context));
    const hadBootstrappedUser = currentUser.user != null;
    let initialAuthReadSucceeded = true;
    const benchmark = getDashboardLoadBenchmark();
    const phase = "auth.initialize:get-current-user";
    benchmark?.begin(phase);
    yield* Effect.raceFirst(
      readAuthUserAfterInitialLinkRestore(context).pipe(
        Effect.match({
          onSuccess: (authUser) => {
            if (!readSignal.aborted) authSession.setAuthUser(authUser);
          },
          onFailure: (error) => {
            if (readSignal.aborted) return;
            initialAuthReadSucceeded = false;
            authSession.failInitialRead();
            logger.error(
              "Failed to read current auth user during auth bootstrap",
              { error },
            );
          },
        }),
      ),
      awaitAccountChange(readSignal),
    );
    benchmark?.end(phase);
    if (signal.aborted) return;
    authSession.completeInitialRead();
    if (initialAuthReadSucceeded && authSession.authUser == null) {
      yield* clearProfile;
      if (signal.aborted || authSession.authUser != null) return;
      events.emitDetached({
        type: "authStateChanged",
        user: null,
        hasAuthSession: false,
      });
    } else if (
      hadBootstrappedUser &&
      authSession.authUser != null &&
      currentUser.user?.id !== authSession.authUser.uid
    ) {
      yield* clearProfile;
    }
  });
}

/** The session is good, but the next start can read an old profile. */
function reportFailedStore(
  logger: AuthOperationContext["logger"],
  error: unknown,
): Effect.Effect<void> {
  return Effect.sync(() =>
    logger.error("Failed to store the current user on this device", { error }),
  );
}

/**
 * Announces the end of a session, and loads the profile of each other user.
 * Returns the unsubscribe.
 */
function listenForAuthChanges(
  context: HydrationContext &
    ExtensionSessionLinkSideDeps & { signal: AbortSignal },
): () => void {
  const { auth, logger, authSession, currentUser, events, signal } = context;
  return auth.onAuthStateChanged((authUser) => {
    if (signal.aborted) {
      return;
    }
    // The session client starts with an empty notification, also when its read
    // failed. The first read below knows whether nobody is signed in.
    if (!authUser && authSession.authUser === undefined) return;
    const nextAuthUserId = authUser?.uid ?? null;
    // After a failed first read, only the profile tells whose page is open.
    const previousAuthUserId =
      authSession.authUser?.uid ??
      (authUser ? null : (currentUser.user?.id ?? null));
    authSession.setAuthUser(authUser);
    if (
      !authSession.hasCompletedInitialRead ||
      previousAuthUserId === nextAuthUserId
    ) {
      return;
    }
    const hydrationSignal = authSession.accountSignal;
    currentUser.setUser(
      currentUser.user?.id === nextAuthUserId ? currentUser.user : null,
    );
    void runBoundaryEffect(
      Effect.tryPromise({
        try: () => currentUser.persist(),
        catch: (error) => error,
      }).pipe(Effect.catch((error) => reportFailedStore(logger, error))),
    );
    if (!authUser) {
      events.emitDetached({
        type: "authStateChanged",
        user: null,
        hasAuthSession: false,
      });
      return;
    }
    const hydration = Effect.tryPromise({
      try: () => hydrateCurrentUser(context, authUser),
      catch: (error) => error,
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (signal.aborted || hydrationSignal.aborted) return;
          logger.error("Failed to hydrate user after auth change", { error });
          events.emitDetached({
            type: "authStateChanged",
            user: null,
            hasAuthSession: true,
          });
        }),
      ),
      Effect.ignore,
    );
    void Effect.runPromiseExit(hydration, { signal: hydrationSignal });
  });
}

/** The auth user in memory, or a new read before the first one ended. */
export async function getCurrentAuthUser(
  context: AuthUserReadContext,
): Promise<AuthUser | null> {
  const { authSession } = context;
  if (
    authSession.hasCompletedInitialRead &&
    authSession.authUser !== undefined
  ) {
    return authSession.authUser;
  }
  const signal = authSession.accountSignal;
  try {
    const user = await runRpcRead(
      readAuthUserAfterInitialLinkRestore(context),
      signal,
    );
    if (!signal.aborted) return user;
  } catch (error) {
    if (!signal.aborted) throw error;
  }
  // Cleanup leaves the session unknown, which does not mean signed out.
  if (authSession.authUser === undefined) throw signal.reason;
  return authSession.authUser;
}

/**
 * In the web app without a session, the session this browser's sign-in
 * link restores at startup still counts: the read waits for that restore
 * before it reports no session, so a signed-in route never sends the
 * person to sign in. The extension does not wait: holding its startup on
 * that request kept it from opening the onboarding tab after install.
 */
function readAuthUserAfterInitialLinkRestore(
  context: AuthUserReadContext,
): Effect.Effect<AuthUser | null, unknown> {
  const { auth, authSession } = context;
  const read = Effect.tryPromise({
    try: () => auth.getCurrentUser(),
    catch: (error) => error,
  });
  return Effect.gen(function* () {
    const user = yield* read;
    const link = authSession.initialLinkRun;
    if (
      user != null ||
      !link ||
      getExtensionSessionLinkSide(context) !== "web"
    ) {
      return user;
    }
    // The link reports its own failure and keeps it in syncState.
    yield* Effect.promise(() => link.catch(() => undefined));
    return yield* read;
  });
}
