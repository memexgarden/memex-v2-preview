import type { AuthUser } from "@app/common/features/auth/services/types";
import { timeDashboardLoad } from "@/features/core/utils/dashboard-load-benchmark";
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
import type { AuthOperationContext } from "./operation-context";

type AuthUserReadContext = ExtensionSessionLinkSideDeps &
  Pick<AuthOperationContext, "auth" | "authSession">;

/**
 * Starts the sign-in link and the auth listener, then reads the first auth
 * user. The profile loads later, on request.
 */
export async function startAuthSession(
  context: ExtensionSessionLinkSetupContext &
    Pick<AuthOperationContext, "authSession">,
): Promise<void> {
  const { logger, authSession, currentUser, events } = context;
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
  context.registerCleanup(listenForAuthChanges(context));
  const hadBootstrappedUser = currentUser.user != null;
  let initialAuthReadSucceeded = false;
  try {
    const authUser = await timeDashboardLoad(
      "auth.initialize:get-current-user",
      () => readAuthUserAfterInitialLinkRestore(context),
    );
    authSession.setAuthUser(authUser);
    initialAuthReadSucceeded = true;
  } catch (error) {
    authSession.setAuthUser(null);
    logger.error("Failed to read current auth user during auth bootstrap", {
      error,
    });
  }
  authSession.completeInitialRead();
  if (initialAuthReadSucceeded && authSession.authUser == null) {
    await currentUser.clear().catch(() => undefined);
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
    await currentUser.clear().catch(() => undefined);
  }
}

/** Loads the profile again for each other user; returns the unsubscribe. */
function listenForAuthChanges(
  context: HydrationContext & Pick<AuthOperationContext, "authSession">,
): () => void {
  const { auth, logger, authSession, currentUser, events } = context;
  return auth.onAuthStateChanged((authUser) => {
    const nextAuthUserId = authUser?.uid ?? null;
    const previousAuthUserId = authSession.authUser?.uid ?? null;
    authSession.setAuthUser(authUser);
    if (
      !authSession.hasCompletedInitialRead ||
      previousAuthUserId === nextAuthUserId
    ) {
      return;
    }
    if (previousAuthUserId !== nextAuthUserId) {
      currentUser.setUser(
        currentUser.user?.id === nextAuthUserId ? currentUser.user : null,
      );
      void currentUser.persist().catch(() => undefined);
    }
    void hydrateCurrentUser(context, authUser).catch((error) => {
      logger.error("Failed to hydrate user after auth change", { error });
      events.emitDetached({
        type: "authStateChanged",
        user: null,
        hasAuthSession: authUser != null,
      });
    });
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
  const authUser = await readAuthUserAfterInitialLinkRestore(context);
  if (authSession.hasCompletedInitialRead) {
    authSession.setAuthUser(authUser);
  }
  return authUser;
}

/**
 * In the web app without a session, the session this browser's sign-in
 * link restores at startup still counts: the read waits for that restore
 * before it reports no session, so a signed-in route never sends the
 * person to sign in. The extension does not wait: holding its startup on
 * that request kept it from opening the onboarding tab after install.
 */
async function readAuthUserAfterInitialLinkRestore(
  context: AuthUserReadContext,
): Promise<AuthUser | null> {
  const { auth, authSession } = context;
  const authUser = await auth.getCurrentUser();
  if (
    authUser != null ||
    authSession.initialLinkRun == null ||
    getExtensionSessionLinkSide(context) !== "web"
  ) {
    return authUser;
  }
  // A failed restore is captured in its run and kept in syncState.
  await authSession.initialLinkRun.catch(() => undefined);
  return auth.getCurrentUser();
}
