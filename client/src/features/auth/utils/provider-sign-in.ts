import { Effect } from "effect";
import type {
  AuthSessionPayload,
  AuthUser,
  CompletedOAuthSessionPayload,
} from "@app/common/features/auth/services/types";
import type { CloudFunctionMap } from "@app/common/features/cloud-functions/services/types";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import { isRecentlyCreatedAuthUser } from "./auth-user-checks";
import { commitCurrentUserEffect } from "./commit-current-user";
import {
  hydrateCurrentUser,
  type HydrationContext,
} from "./hydrate-current-user";
import type { AuthOperationContext } from "./operation-context";
import { readUserDoc, waitForUserDoc } from "./read-user-doc";

type ProviderSignInContext = HydrationContext &
  Pick<AuthOperationContext, "cloudFunctions">;

export async function loginWithToken(
  context: Pick<
    AuthOperationContext,
    "auth" | "cloudFunctions" | "logger" | "userInitialization"
  >,
  session: AuthSessionPayload,
  options?: { skipUserInitialization?: boolean },
) {
  const { auth, logger, userInitialization } = context;
  try {
    const authUser = await auth.loginWithCustomToken(session);
    const refreshedSession = await auth.refreshIdToken().catch(() => null);
    const isNewUser = isRecentlyCreatedAuthUser(authUser);
    if (!options?.skipUserInitialization) {
      await userInitialization.initializeOnce({
        userId: authUser.uid,
        accessToken: refreshedSession?.accessToken,
      });
    }
    await syncLinkedXProfile(
      context,
      refreshedSession?.providerToken ?? session.providerToken,
      refreshedSession?.accessToken ?? session.accessToken,
    );
    return {
      isNewUser,
      session: refreshedSession ?? session,
    };
  } catch (e) {
    logger.error("Failed to log in with token", {
      error: e,
    });
    throw e;
  }
}

export async function completeOAuthFromCallbackUrl(
  context: ProviderSignInContext,
  callbackUrl: string,
) {
  const { auth } = context;
  const completedSession = await auth.completeOAuthFromCallbackUrl(callbackUrl);
  const providerAuthUser = await auth.getCurrentUser();
  const { isNewUser } = await finishProviderSignIn(
    context,
    completedSession,
    providerAuthUser,
  );
  return { isNewUser };
}

const call = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (error) => error });

/**
 * Initializes and loads the profile of a session that a provider confirmed.
 * Fails when another account takes the session before the last step.
 */
export function finishProviderSignIn(
  context: ProviderSignInContext,
  completedSession: CompletedOAuthSessionPayload,
  authUser: AuthUser | null,
) {
  const { authSession, userInitialization } = context;
  const signal = authUser && authSession.profileSignal(authUser.uid);
  const requireSameAccount = Effect.suspend(() =>
    authUser && signal && authSession.hasLeftAccount(authUser.uid, signal)
      ? Effect.fail(new AccountChangedError())
      : Effect.void,
  );
  return Effect.runPromise(
    Effect.gen(function* () {
      if (completedSession.providerId === "twitter") {
        if (authUser?.uid) {
          yield* call(() =>
            userInitialization.initializeOnce({
              userId: authUser.uid,
              accessToken: completedSession.accessToken,
              providerId: completedSession.providerId,
              providerToken: completedSession.providerToken,
            }),
          );
          yield* requireSameAccount;
          yield* call(() =>
            syncLinkedXProfile(
              context,
              completedSession.providerToken,
              completedSession.accessToken,
            ),
          );
          yield* requireSameAccount;
        }
        yield* claimTwitterBotAccountEffect(context, {});
      }
      if (
        (completedSession.providerId === "google" ||
          completedSession.providerId === "chatgpt" ||
          completedSession.providerId === "claude" ||
          completedSession.providerId === "grok") &&
        authUser?.uid
      ) {
        yield* call(() =>
          userInitialization.initializeOnce({
            userId: authUser.uid,
            accessToken: completedSession.accessToken,
            providerId: completedSession.providerId,
            providerToken: completedSession.providerToken,
          }),
        );
      }
      yield* requireSameAccount;
      const isNewUser = authUser ? isRecentlyCreatedAuthUser(authUser) : false;
      const user = yield* call(() => hydrateCurrentUser(context, authUser));
      if (authUser && !user) {
        yield* requireSameAccount;
        return yield* Effect.fail(
          new Error(
            "Authenticated session created, but user profile could not be loaded",
          ),
        );
      }
      return {
        isNewUser,
        user,
      };
    }),
  );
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
type TwitterClaimInput = CloudFunctionMap["claim-twitter-bot-account"]["input"];

export function claimTwitterBotAccount(
  context: TwitterClaimContext,
  params: TwitterClaimInput,
) {
  return Effect.runPromise(claimTwitterBotAccountEffect(context, params));
}

/** Claims the account, then loads the profile that the claim changed. */
function claimTwitterBotAccountEffect(
  context: TwitterClaimContext,
  params: TwitterClaimInput,
) {
  const { auth, authSession, cloudFunctions } = context;
  return Effect.gen(function* () {
    const authUser = yield* call(() => auth.getCurrentUser());
    const signal = authUser && authSession.profileSignal(authUser.uid);
    const result = yield* call(() =>
      cloudFunctions.callFunction("claim-twitter-bot-account", params),
    );
    // The claim is done. Another account loads its own profile.
    if (!authUser || !signal || signal.aborted) {
      return result;
    }
    const refreshedUser =
      (yield* call(() => readUserDoc(context, authUser))) ??
      (yield* call(() => waitForUserDoc(context, authUser, 1)));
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

async function syncLinkedXProfile(
  {
    cloudFunctions,
    logger,
  }: Pick<ProviderSignInContext, "cloudFunctions" | "logger">,
  providerToken: string | null | undefined,
  accessToken?: string,
): Promise<void> {
  const normalizedProviderToken = providerToken?.trim();
  if (!normalizedProviderToken) {
    return;
  }
  try {
    await cloudFunctions.call(
      "sync-x-profile",
      {
        providerToken: normalizedProviderToken,
      },
      {
        accessToken,
      },
    );
  } catch (error) {
    logger.error("Failed to sync linked X profile", {
      error,
    });
  }
}
