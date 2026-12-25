import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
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
import { watchSignIn } from "./require-sign-in-account";

type ExtensionSessionLinkContext = HydrationContext &
  Pick<
    AuthOperationContext,
    | "disableExtensionAuthSync"
    | "isObsidian"
    | "errorHandling"
    | "extensionSessionLinkStorage"
    | "getActiveBackendProfile"
    | "sessionLink"
    | "setSyncState"
  >;

export type ExtensionSessionLinkSetupContext = ExtensionSessionLinkContext & {
  registerCleanup(cleanup: () => void): void;
};

const call = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (error) => error });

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
        void runBoundaryEffect(handleNavigation(context, navigation));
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

function handleNavigation(
  context: ExtensionSessionLinkContext,
  navigation: ExtensionSessionLinkNavigation,
): Effect.Effect<void> {
  return Effect.gen(function* () {
    const { discovery } = yield* call(() => context.getActiveBackendProfile());
    return yield* Effect.try({
      try: () => {
        const { origin } = new URL(navigation.url);
        return (
          origin === new URL(discovery.publicOrigin).origin ||
          origin === new URL(discovery.appUrl).origin
        );
      },
      catch: (error) => error,
    });
  }).pipe(
    Effect.catch((error) =>
      Effect.sync(() => {
        context.errorHandling.captureError(error, {
          context: "Extension sign-in link: match instance navigation",
          errorClass: "yellow",
        });
        return false;
      }),
    ),
    Effect.flatMap((isInstancePage) =>
      isInstancePage
        ? // Failures are captured and kept in syncState.
          Effect.ignore(call(() => reconcile(context, navigation)))
        : Effect.void,
    ),
  );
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
function runReconciliation(
  context: ExtensionSessionLinkContext,
  navigation: ExtensionSessionLinkNavigation | null,
): Effect.Effect<void, unknown> {
  const { auth, authSession, errorHandling, setSyncState } = context;
  return Effect.gen(function* () {
    setSyncState("running");
    const { signOutSignal } = authSession;
    const sessionId = yield* call(() => auth.getCurrentSessionId());
    if (sessionId) yield* linkSession(context, { sessionId, signOutSignal });
    else yield* signInThroughLink(context, navigation);
    setSyncState("success");
  }).pipe(
    Effect.tapError((error) =>
      Effect.sync(() => {
        setSyncState("error");
        errorHandling.captureError(error, {
          context: "Extension sign-in link",
          errorClass: "yellow",
        });
      }),
    ),
  );
}

/** Stops when another account or a sign-out comes: the next run handles it. */
function signInThroughLink(
  context: ExtensionSessionLinkContext,
  navigation: ExtensionSessionLinkNavigation | null,
): Effect.Effect<void, unknown> {
  const { auth, authSession, extensionSessionLinkStorage, userInitialization } =
    context;
  return Effect.gen(function* () {
    const requireAccountOf = watchSignIn(authSession);
    const restored = yield* call(() => auth.restoreLinkedExtensionSession());
    if (!restored) return;
    const requireSameAccount = requireAccountOf(restored.user.uid);
    const sessionId = yield* call(() => auth.getCurrentSessionId());
    yield* requireSameAccount;
    if (sessionId) {
      yield* call(() =>
        extensionSessionLinkStorage.setLinkedSessionId(sessionId),
      );
    }
    yield* call(() =>
      userInitialization.initializeOnce({
        userId: restored.user.uid,
        accessToken: restored.session.accessToken,
      }),
    );
    yield* requireSameAccount;
    if (navigation) {
      yield* activateExistingGetStartedTab(context, {
        sourceTabId: navigation.tabId,
        sourceTabUrl: navigation.url,
      });
    }
  }).pipe(
    Effect.catch((error) =>
      error instanceof AccountChangedError ? Effect.void : Effect.fail(error),
    ),
  );
}

function linkSession(
  context: ExtensionSessionLinkContext,
  newSession: { sessionId: string; signOutSignal: AbortSignal },
): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    // A second link would delete the first one while the extension reads it.
    const isLinked = yield* call(() =>
      context.extensionSessionLinkStorage.runInOneTab(() =>
        runBoundaryEffect(recordLink(context, newSession)),
      ),
    );
    if (!isLinked) return;
    if (getExtensionSessionLinkSide(context) === "extension") {
      yield* handoffOnboardingTabsAfterSignIn(context);
    } else {
      // The extension asks for the link only when a page changes its address.
      window.history.replaceState(window.history.state, "");
    }
  });
}

/** Resolves to whether this call recorded a link. */
function recordLink(
  context: ExtensionSessionLinkContext,
  {
    sessionId,
    signOutSignal,
  }: { sessionId: string; signOutSignal: AbortSignal },
): Effect.Effect<boolean, unknown> {
  const { auth, extensionSessionLinkStorage } = context;
  return Effect.gen(function* () {
    const linkedSessionId = yield* call(() =>
      extensionSessionLinkStorage.getLinkedSessionId(),
    );
    if (sessionId === linkedSessionId) return false;
    const authUser = yield* call(() => auth.getCurrentUser());
    const isLinkable = authUser != null && isLinkableAuthUser(authUser);
    if (isLinkable) {
      yield* call(() => auth.linkExtensionSession());
      if (signOutSignal.aborted) {
        // The sign-out removed the link before this one was there. The link
        // must not sign the browser in again.
        yield* call(() => auth.unlinkExtensionSession());
        return false;
      }
    }
    yield* call(() =>
      extensionSessionLinkStorage.setLinkedSessionId(sessionId),
    );
    return isLinkable;
  });
}

// The other side of this browser keeps its own session but must not
// sign this side in again.
export function unlinkExtensionSessionForSignOut(
  context: ExtensionSessionLinkSideDeps &
    Pick<AuthOperationContext, "auth" | "errorHandling">,
): Effect.Effect<void, unknown> {
  const { auth, errorHandling } = context;
  if (!getExtensionSessionLinkSide(context)) return Effect.void;
  return Effect.gen(function* () {
    const authUser = yield* call(() => auth.getCurrentUser());
    if (authUser && isLinkableAuthUser(authUser)) {
      yield* call(() => auth.unlinkExtensionSession());
    }
  }).pipe(
    Effect.tapError((error) =>
      Effect.sync(() =>
        errorHandling.captureError(error, {
          context: "Sign out: remove the extension sign-in link",
          errorClass: "red",
        }),
      ),
    ),
  );
}
