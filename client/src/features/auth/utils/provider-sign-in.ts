import type {
  AuthSessionPayload,
  AuthUser,
  CompletedOAuthSessionPayload,
} from "@app/common/features/auth/services/types";
import type { CloudFunctionMap } from "@app/common/features/cloud-functions/services/types";
import { isRecentlyCreatedAuthUser } from "./auth-user-checks";
import { commitCurrentUser } from "./commit-current-user";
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

/** Initializes and loads the profile of a session that a provider confirmed. */
export async function finishProviderSignIn(
  context: ProviderSignInContext,
  completedSession: CompletedOAuthSessionPayload,
  providerAuthUser: AuthUser | null,
) {
  const { userInitialization } = context;
  if (completedSession.providerId === "twitter") {
    const authUser = providerAuthUser;
    if (authUser?.uid) {
      await userInitialization.initializeOnce({
        userId: authUser.uid,
        accessToken: completedSession.accessToken,
        providerId: completedSession.providerId,
        providerToken: completedSession.providerToken,
      });
      await syncLinkedXProfile(
        context,
        completedSession.providerToken,
        completedSession.accessToken,
      );
    }
    await claimTwitterBotAccount(context, {});
  }
  if (
    (completedSession.providerId === "google" ||
      completedSession.providerId === "chatgpt" ||
      completedSession.providerId === "claude" ||
      completedSession.providerId === "grok") &&
    providerAuthUser?.uid
  ) {
    await userInitialization.initializeOnce({
      userId: providerAuthUser.uid,
      accessToken: completedSession.accessToken,
      providerId: completedSession.providerId,
      providerToken: completedSession.providerToken,
    });
  }
  const authUser = providerAuthUser;
  const isNewUser = authUser ? isRecentlyCreatedAuthUser(authUser) : false;
  const user = await hydrateCurrentUser(context, authUser);
  if (authUser && !user) {
    throw new Error(
      "Authenticated session created, but user profile could not be loaded",
    );
  }
  return {
    isNewUser,
    user,
  };
}

export async function claimTwitterBotAccount(
  context: Pick<
    AuthOperationContext,
    "auth" | "cloudFunctions" | "userStorage" | "currentUser" | "events"
  >,
  params: CloudFunctionMap["claim-twitter-bot-account"]["input"],
) {
  const { auth, cloudFunctions } = context;
  const result = await cloudFunctions.callFunction(
    "claim-twitter-bot-account",
    params,
  );
  const authUser = await auth.getCurrentUser();
  if (!authUser) {
    return result;
  }
  const refreshedUser =
    (await readUserDoc(context, authUser)) ??
    (await waitForUserDoc(context, authUser, 1));
  if (refreshedUser) {
    await commitCurrentUser(context, {
      user: refreshedUser,
      authUserId: authUser.uid,
    });
  }
  return result;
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
