import { isLinkableAuthUser } from "./auth-user-checks";
import {
  attachExtensionSessionLinkNavigationListener,
  type ExtensionSessionLinkNavigation,
} from "./extension-session-link-navigation";
import {
  getExtensionSessionLinkSide,
  type ExtensionSessionLinkSideDeps,
} from "./extension-session-link-side";
import type { HydrationContext } from "./hydrate-current-user";
import {
  activateExistingGetStartedTab,
  handoffOnboardingTabsAfterSignIn,
} from "./onboarding-tab-handoff";
import type { AuthOperationContext } from "./operation-context";

type ExtensionSessionLinkContext = HydrationContext &
  Pick<
    AuthOperationContext,
    | "disableExtensionAuthSync"
    | "isObsidian"
    | "errorHandling"
    | "extensionSessionLinkStorage"
    | "sessionLink"
    | "setSyncState"
  >;

export type ExtensionSessionLinkSetupContext = ExtensionSessionLinkContext & {
  registerCleanup(cleanup: () => void): void;
};

// The web app and the extension sign each other in through the
// instance's sign-in link (see extension-session-link in common).
export async function setupExtensionSessionLink(
  context: ExtensionSessionLinkSetupContext,
): Promise<void> {
  const { auth, setSyncState, registerCleanup } = context;
  const side = getExtensionSessionLinkSide(context);
  if (!side) {
    setSyncState("success");
    return;
  }
  if (side === "extension") {
    const detach = attachExtensionSessionLinkNavigationListener(
      (navigation) => {
        void handleNavigation(context, navigation);
      },
    );
    if (detach) {
      registerCleanup(detach);
    }
  }
  registerCleanup(
    auth.onAuthStateChanged(() => {
      // Failures are captured and kept in syncState.
      void reconcile(context).catch(() => undefined);
    }),
  );
  await reconcile(context);
}

async function handleNavigation(
  context: ExtensionSessionLinkContext,
  navigation: ExtensionSessionLinkNavigation,
): Promise<void> {
  try {
    const { getActiveBackendProfile } =
      await import("@/features/self-hosting/extension/backend-profiles");
    const { discovery } = await getActiveBackendProfile();
    const origin = new URL(navigation.url).origin;
    if (
      origin !== new URL(discovery.publicOrigin).origin &&
      origin !== new URL(discovery.appUrl).origin
    ) {
      return;
    }
  } catch (error) {
    context.errorHandling.captureError(error, {
      context: "Extension sign-in link: match instance navigation",
      errorClass: "yellow",
    });
    return;
  }
  // Failures are captured and kept in syncState.
  await reconcile(context, navigation).catch(() => undefined);
}

function reconcile(
  context: ExtensionSessionLinkContext,
  navigation: ExtensionSessionLinkNavigation | null = null,
): Promise<void> {
  return context.sessionLink.reconcile(navigation, (nextNavigation) =>
    runReconciliation(context, nextNavigation),
  );
}

/**
 * Without a session, sign in through this browser's link. With a session
 * this client has not linked yet (a new sign-in), record it as the link.
 */
async function runReconciliation(
  context: ExtensionSessionLinkContext,
  navigation: ExtensionSessionLinkNavigation | null,
): Promise<void> {
  const {
    auth,
    errorHandling,
    extensionSessionLinkStorage,
    userInitialization,
    setSyncState,
  } = context;
  setSyncState("running");
  try {
    const sessionId = await auth.getCurrentSessionId();
    if (!sessionId) {
      const restored = await auth.restoreLinkedExtensionSession();
      if (restored) {
        const restoredSessionId = await auth.getCurrentSessionId();
        if (restoredSessionId) {
          await extensionSessionLinkStorage.setLinkedSessionId(
            restoredSessionId,
          );
        }
        await userInitialization.initializeOnce({
          userId: restored.user.uid,
          accessToken: restored.session.accessToken,
        });
        if (navigation) {
          await activateExistingGetStartedTab(context, {
            sourceTabId: navigation.tabId,
            sourceTabUrl: navigation.url,
          });
        }
      }
    } else if (
      sessionId !== (await extensionSessionLinkStorage.getLinkedSessionId())
    ) {
      const authUser = await auth.getCurrentUser();
      if (authUser && isLinkableAuthUser(authUser)) {
        await auth.linkExtensionSession();
      }
      await extensionSessionLinkStorage.setLinkedSessionId(sessionId);
      if (
        getExtensionSessionLinkSide(context) === "extension" &&
        authUser &&
        isLinkableAuthUser(authUser)
      ) {
        await handoffOnboardingTabsAfterSignIn(context);
      }
    }
    setSyncState("success");
  } catch (error) {
    setSyncState("error");
    errorHandling.captureError(error, {
      context: "Extension sign-in link",
      errorClass: "yellow",
    });
    throw error;
  }
}

// The other side of this browser keeps its own session but must not
// sign this side in again.
export async function unlinkExtensionSessionForSignOut(
  context: ExtensionSessionLinkSideDeps &
    Pick<AuthOperationContext, "auth" | "errorHandling">,
): Promise<void> {
  const { auth, errorHandling } = context;
  if (!getExtensionSessionLinkSide(context)) {
    return;
  }
  try {
    const authUser = await auth.getCurrentUser();
    if (authUser && isLinkableAuthUser(authUser)) {
      await auth.unlinkExtensionSession();
    }
  } catch (error) {
    errorHandling.captureError(error, {
      context: "Sign out: remove the extension sign-in link",
      errorClass: "red",
    });
    throw error;
  }
}
