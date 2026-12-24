import { Effect } from "effect";
import type {
  AuthSecondFactorVerification,
  AuthUser,
} from "@app/common/features/auth/services/types";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { UserDoc } from "@app/common/features/users/types";
import {
  getClientTimeZone,
  isRecentlyCreatedAuthUser,
} from "./auth-user-checks";
import { authenticationAction } from "./authentication-action";
import { commitCurrentUserEffect } from "./commit-current-user";
import type { HydrationContext } from "./hydrate-current-user";
import type { AuthOperationContext } from "./operation-context";
import { finishProviderSignIn } from "./provider-sign-in";
import { readUserDocEffect, waitForUserDocEffect } from "./read-user-doc";
import { redirectNewUser } from "./redirect-new-user";
import { watchSignIn } from "./require-sign-in-account";

type FinishSignInContext = Pick<
  AuthOperationContext,
  | "logger"
  | "userStorage"
  | "extensionBrowser"
  | "isWebApp"
  | "authSession"
  | "currentUser"
  | "userInitialization"
  | "events"
  | "callingTabId"
>;

type SignedInUser = UserDoc & { isNewUser: boolean };

const call = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (error) => error });

export function authWithEmailAndPassword(
  context: FinishSignInContext & Pick<AuthOperationContext, "auth">,
  {
    email,
    password,
    method,
  }: { email: string; password: string; method: "login" | "signup" },
): Effect.Effect<SignedInUser, unknown> {
  return Effect.gen(function* () {
    const requireAccountOf = watchSignIn(context.authSession);
    const clientTimeZone = getClientTimeZone();
    const authUser = yield* call(() =>
      context.auth.authWithEmailAndPassword(email, password, method, {
        clientTimeZone,
      }),
    );
    return yield* finishEmailPasswordSignIn(context, {
      authUser,
      method,
      clientTimeZone,
      requireSameAccount: requireAccountOf(authUser.uid),
    });
  });
}

export function signInWithPasswordOrChallenge(
  context: FinishSignInContext &
    Pick<AuthOperationContext, "auth" | "errorHandling">,
  email: string,
  password: string,
) {
  const signIn = Effect.gen(function* () {
    const requireAccountOf = watchSignIn(context.authSession);
    const first = yield* call(() =>
      context.auth.signInWithPasswordOrChallenge(email, password),
    );
    if ("challenge" in first) return first;
    const user = yield* finishEmailPasswordSignIn(context, {
      authUser: first.user,
      method: "login",
      requireSameAccount: requireAccountOf(first.user.uid),
    });
    return { user };
  });
  return authenticationAction(context, "Email sign-in", () =>
    runBoundaryEffect(signIn),
  );
}

export function signInWithSecondFactor(
  context: FinishSignInContext &
    HydrationContext &
    Pick<AuthOperationContext, "cloudFunctions" | "errorHandling">,
  verification: AuthSecondFactorVerification,
): Promise<SignedInUser> {
  const signIn = Effect.gen(function* () {
    const requireAccountOf = watchSignIn(context.authSession);
    const { user: authUser, session } = yield* call(() =>
      context.auth.signInWithSecondFactor(verification),
    );
    const requireSameAccount = requireAccountOf(authUser.uid);
    if (!session.providerId) {
      return yield* finishEmailPasswordSignIn(context, {
        authUser,
        method: "login",
        requireSameAccount,
      });
    }
    const profile = yield* call(() =>
      finishProviderSignIn(context, session, authUser),
    );
    yield* requireSameAccount;
    if (!profile.user) {
      return yield* Effect.fail(
        new Error("The signed-in profile could not be loaded."),
      );
    }
    return { ...profile.user, isNewUser: profile.isNewUser };
  });
  return authenticationAction(context, "Two-factor sign-in", () =>
    runBoundaryEffect(signIn),
  );
}

export function convertAnonymousUserWithEmailAndPassword(
  context: Pick<
    AuthOperationContext,
    | "auth"
    | "userStorage"
    | "authSession"
    | "currentUser"
    | "userInitialization"
    | "events"
  >,
  email: string,
  password: string,
): Effect.Effect<SignedInUser, unknown> {
  const { auth, authSession, userStorage, currentUser, userInitialization } =
    context;
  return Effect.gen(function* () {
    const requireAccountOf = watchSignIn(authSession);
    const authUser = yield* call(() => auth.getCurrentUser());
    if (!authUser?.isAnonymous) {
      return yield* Effect.fail(new Error("Current user is not anonymous"));
    }
    const requireSameAccount = requireAccountOf(authUser.uid);
    const clientTimeZone = getClientTimeZone();
    const convertedAuthUser = yield* call(() =>
      auth.convertAnonymousUserWithEmailAndPassword(email, password, {
        guestUserId: authUser.uid,
        clientTimeZone,
      }),
    );
    if (convertedAuthUser.uid !== authUser.uid) {
      return yield* Effect.fail(
        new Error("Anonymous conversion changed user id"),
      );
    }
    const accessToken =
      convertedAuthUser.accessToken ??
      (yield* call(() => auth.refreshIdToken())).accessToken;
    yield* requireSameAccount;
    yield* call(() =>
      userInitialization.initializeOnce({
        userId: authUser.uid,
        accessToken,
        clientTimeZone,
      }),
    );
    yield* requireSameAccount;
    yield* call(() => userStorage.updateUser(authUser.uid, { email }));
    yield* requireSameAccount;
    currentUser.setHydratedAuthUserId(undefined);
    const hydratedAuthUser = {
      ...convertedAuthUser,
      email,
      isAnonymous: false,
    };
    authSession.setAuthUser(hydratedAuthUser);
    const user =
      (yield* readUserDocEffect(context, hydratedAuthUser)) ??
      (yield* waitForUserDocEffect(context, hydratedAuthUser));
    yield* requireSameAccount;
    if (!user) {
      return yield* Effect.fail(
        new Error("Failed to refresh converted anonymous user"),
      );
    }
    yield* commitCurrentUserEffect(context, {
      user,
      signal: authSession.profileSignal(user.id),
    });
    yield* requireSameAccount;
    return { ...user, isNewUser: false };
  });
}

/**
 * Loads the profile of a new session and makes it the current one. The user
 * submitted the sign-in, so it finishes also when its page closes.
 */
function finishEmailPasswordSignIn(
  context: FinishSignInContext,
  {
    authUser,
    method,
    requireSameAccount,
    clientTimeZone = getClientTimeZone(),
  }: {
    authUser: AuthUser & { accessToken?: string };
    method: "login" | "signup";
    requireSameAccount: ReturnType<ReturnType<typeof watchSignIn>>;
    clientTimeZone?: string | null;
  },
): Effect.Effect<SignedInUser, unknown> {
  const { authSession, userStorage, userInitialization } = context;
  return Effect.gen(function* () {
    const isNewUser =
      method === "signup" || isRecentlyCreatedAuthUser(authUser);
    yield* call(() =>
      userInitialization.initializeOnce({
        userId: authUser.uid,
        accessToken: authUser.accessToken ?? undefined,
        clientTimeZone,
      }),
    );
    yield* requireSameAccount;
    const user = yield* call(() => userStorage.getUser(authUser.uid));
    yield* requireSameAccount;
    if (!user) {
      return yield* Effect.fail(new Error("Failed to get user"));
    }
    yield* call(() =>
      redirectNewUser(context, {
        isNewUser,
        tabId: context.callingTabId,
        user,
      }),
    );
    yield* requireSameAccount;
    authSession.setAuthUser(authUser);
    yield* commitCurrentUserEffect(context, {
      user,
      authUserId: authUser.uid,
      signal: authSession.profileSignal(authUser.uid),
    });
    yield* requireSameAccount;
    return { ...user, isNewUser };
  });
}
