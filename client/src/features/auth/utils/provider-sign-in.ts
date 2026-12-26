import { Effect } from "effect";
import type {
  AuthSessionPayload,
  AuthUser,
  CompletedOAuthSessionPayload,
} from "@app/common/features/auth/services/types";
import type { CloudFunctionMap } from "@app/common/features/cloud-functions/services/types";
import type { UserDoc } from "@app/common/features/users/types";
import {
  AccountChangedError,
  readAccountAccessToken,
} from "@/features/core/utils/require-current-account";
import { isRecentlyCreatedAuthUser } from "./auth-user-checks";
import { commitCurrentUserEffect } from "./commit-current-user";
import {
  hydrateCurrentUser,
  type HydrationContext,
} from "./hydrate-current-user";
import type { AuthOperationContext } from "./operation-context";
import { readUserDocEffect, waitForUserDocEffect } from "./read-user-doc";
import {
  watchSignIn,
  type SignInAccountCheck,
} from "./require-sign-in-account";

type ProviderSignInContext = HydrationContext &
  Pick<AuthOperationContext, "cloudFunctions">;

const call = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (error) => error });

/**
 * Takes a session that another page or the native app got. Fails when the
 * session of another account or a sign-out comes before the last step.
 */
export function loginWithToken(
  context: Pick<
    AuthOperationContext,
    "auth" | "authSession" | "cloudFunctions" | "logger" | "userInitialization"
  >,
  session: AuthSessionPayload,
  options?: { skipUserInitialization?: boolean },
): Effect.Effect<{ isNewUser: boolean; session: AuthSessionPayload }, unknown> {
  const { auth, authSession, logger, userInitialization } = context;
  return Effect.gen(function* () {
    const requireAccountOf = watchSignIn(authSession);
    const authUser = yield* call(() => auth.loginWithCustomToken(session));
    const requireSameAccount = requireAccountOf(authUser.uid);
    const refreshedSession = yield* call(() =>
      auth.refreshIdToken().catch(() => null),
    );
    yield* requireSameAccount;
    if (!options?.skipUserInitialization) {
      yield* call(() =>
        userInitialization.initializeOnce({
          userId: authUser.uid,
          accessToken: refreshedSession?.accessToken,
        }),
      );
      yield* requireSameAccount;
    }
    yield* syncLinkedXProfile(
      context,
      refreshedSession?.providerToken ?? session.providerToken,
      refreshedSession?.accessToken ?? session.accessToken,
    );
    yield* requireSameAccount;
    return {
      isNewUser: isRecentlyCreatedAuthUser(authUser),
      session: refreshedSession ?? session,
    };
  }).pipe(
    Effect.tapError((error) =>
      Effect.sync(() => logger.error("Failed to log in with token", { error })),
    ),
  );
}

export function completeOAuthFromCallbackUrl(
  context: ProviderSignInContext,
  callbackUrl: string,
): Effect.Effect<{ isNewUser: boolean }, unknown> {
  const { auth, authSession } = context;
  return Effect.gen(function* () {
    const requireAccountOf = watchSignIn(authSession);
    const { user: authUser, ...session } = yield* call(() =>
      auth.completeOAuthFromCallbackUrl(callbackUrl),
    );
    const { isNewUser } = yield* finishProviderSignIn(context, {
      session,
      authUser,
      requireSameAccount: requireAccountOf(authUser.uid),
    });
    return { isNewUser };
  });
}

/**
 * Initializes and loads the profile of a session that a provider confirmed.
 * Fails when another account takes the session before the last step.
 */
export function finishProviderSignIn(
  context: ProviderSignInContext,
  {
    session,
    authUser,
    requireSameAccount,
  }: {
    session: CompletedOAuthSessionPayload;
    authUser: AuthUser;
    requireSameAccount: SignInAccountCheck;
  },
): Effect.Effect<{ isNewUser: boolean; user: UserDoc }, unknown> {
  const { userInitialization } = context;
  const { providerId, providerToken, accessToken } = session;
  return Effect.gen(function* () {
    yield* requireSameAccount;
    if (
      providerId === "twitter" ||
      providerId === "google" ||
      providerId === "chatgpt" ||
      providerId === "claude" ||
      providerId === "grok"
    ) {
      yield* call(() =>
        userInitialization.initializeOnce({
          userId: authUser.uid,
          accessToken,
          providerId,
          providerToken,
        }),
      );
      yield* requireSameAccount;
    }
    if (providerId === "twitter") {
      yield* syncLinkedXProfile(context, providerToken, accessToken);
      yield* requireSameAccount;
      yield* claimTwitterBotAccount(context, {
        expectedUserId: authUser.uid,
      });
      yield* requireSameAccount;
    }
    const user = yield* call(() => hydrateCurrentUser(context, authUser));
    yield* requireSameAccount;
    if (!user) {
      return yield* Effect.fail(
        new Error(
          "Authenticated session created, but user profile could not be loaded",
        ),
      );
    }
    return { isNewUser: isRecentlyCreatedAuthUser(authUser), user };
  });
}

type TwitterClaimContext = Pick<
  AuthOperationContext,
  | "auth"
  | "authSession"
  | "cloudFunctions"
  | "userStorage"
  | "currentUser"
  | "events"
>;
type TwitterClaimInput =
  CloudFunctionMap["claim-twitter-bot-account"]["input"] & {
    /** The claim is refused for another account. */
    expectedUserId?: string;
  };

export function claimTwitterBotAccount(
  context: TwitterClaimContext,
  { expectedUserId, ...params }: TwitterClaimInput,
) {
  const { auth, authSession, cloudFunctions } = context;
  return Effect.gen(function* () {
    const authUser = yield* call(() => auth.getCurrentUser());
    if (expectedUserId !== undefined && authUser?.uid !== expectedUserId) {
      return yield* Effect.fail(new AccountChangedError());
    }
    const signal = authUser && authSession.profileSignal(authUser.uid);
    const accessToken =
      authUser && (yield* readAccountAccessToken(auth, authUser.uid));
    const result = yield* call(() =>
      cloudFunctions.callFunction(
        "claim-twitter-bot-account",
        params,
        accessToken ? { accessToken } : undefined,
      ),
    );
    // The claim is done. Another account loads its own profile.
    if (!authUser || !signal || signal.aborted) {
      return result;
    }
    const refreshedUser =
      (yield* readUserDocEffect(context, authUser)) ??
      (yield* waitForUserDocEffect(context, authUser, 1));
    if (refreshedUser) {
      yield* commitCurrentUserEffect(context, {
        user: refreshedUser,
        authUserId: authUser.uid,
        signal,
      });
    }
    return result;
  });
}

/** The sign-in is good without the X profile, so a failure is only logged. */
function syncLinkedXProfile(
  {
    cloudFunctions,
    logger,
  }: Pick<ProviderSignInContext, "cloudFunctions" | "logger">,
  providerToken: string | null | undefined,
  accessToken: string | undefined,
): Effect.Effect<void> {
  const normalizedProviderToken = providerToken?.trim();
  if (!normalizedProviderToken) return Effect.void;
  return call(() =>
    cloudFunctions.call(
      "sync-x-profile",
      { providerToken: normalizedProviderToken },
      { accessToken },
    ),
  ).pipe(
    Effect.catch((error) =>
      Effect.sync(() =>
        logger.error("Failed to sync linked X profile", { error }),
      ),
    ),
    Effect.asVoid,
  );
}
