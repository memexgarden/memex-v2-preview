import type {
  AuthSecondFactorVerification,
  AuthUser,
} from "@app/common/features/auth/services/types";
import type { UserDoc } from "@app/common/features/users/types";
import {
  getClientTimeZone,
  isRecentlyCreatedAuthUser,
} from "./auth-user-checks";
import { authenticationAction } from "./authentication-action";
import { commitCurrentUser } from "./commit-current-user";
import type { HydrationContext } from "./hydrate-current-user";
import type { AuthOperationContext } from "./operation-context";
import { finishProviderSignIn } from "./provider-sign-in";
import { readUserDoc, waitForUserDoc } from "./read-user-doc";
import { redirectNewUser } from "./redirect-new-user";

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

export async function authWithEmailAndPassword(
  context: FinishSignInContext & Pick<AuthOperationContext, "auth">,
  email: string,
  password: string,
  method: "login" | "signup",
) {
  const clientTimeZone = getClientTimeZone();
  const authUser = await context.auth.authWithEmailAndPassword(
    email,
    password,
    method,
    {
      clientTimeZone,
    },
  );
  return finishEmailPasswordSignIn(context, authUser, method, clientTimeZone);
}

export function signInWithPasswordOrChallenge(
  context: FinishSignInContext &
    Pick<AuthOperationContext, "auth" | "errorHandling">,
  email: string,
  password: string,
) {
  const { auth } = context;
  return authenticationAction(context, "Email sign-in", async () => {
    const first = await auth.signInWithPasswordOrChallenge(email, password);
    if ("challenge" in first) return first;
    return {
      user: await finishEmailPasswordSignIn(context, first.user, "login"),
    };
  });
}

export function signInWithSecondFactor(
  context: FinishSignInContext &
    HydrationContext &
    Pick<AuthOperationContext, "cloudFunctions" | "errorHandling">,
  verification: AuthSecondFactorVerification,
) {
  const { auth } = context;
  return authenticationAction(context, "Two-factor sign-in", async () => {
    const { user, session } = await auth.signInWithSecondFactor(verification);
    if (!session.providerId)
      return finishEmailPasswordSignIn(context, user, "login");
    const profile = await finishProviderSignIn(context, session, user);
    if (!profile.user)
      throw new Error("The signed-in profile could not be loaded.");
    return { ...profile.user, isNewUser: profile.isNewUser };
  });
}

export async function convertAnonymousUserWithEmailAndPassword(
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
): Promise<
  UserDoc & {
    isNewUser?: boolean;
  }
> {
  const { auth, userStorage, currentUser, userInitialization } = context;
  const authUser = await auth.getCurrentUser();
  if (!authUser?.isAnonymous) {
    throw new Error("Current user is not anonymous");
  }
  const clientTimeZone = getClientTimeZone();
  const convertedAuthUser = await auth.convertAnonymousUserWithEmailAndPassword(
    email,
    password,
    {
      clientTimeZone,
    },
  );
  if (convertedAuthUser.uid !== authUser.uid) {
    throw new Error("Anonymous conversion changed user id");
  }
  const accessToken =
    convertedAuthUser.accessToken ?? (await auth.refreshIdToken()).accessToken;
  await userInitialization.initializeOnce({
    userId: authUser.uid,
    accessToken,
    clientTimeZone,
  });
  await userStorage.updateUser(authUser.uid, {
    email,
  });
  currentUser.setHydratedAuthUserId(undefined);
  const hydratedAuthUser = {
    ...convertedAuthUser,
    email,
    isAnonymous: false,
  };
  context.authSession.setAuthUser(hydratedAuthUser);
  const user =
    (await readUserDoc(context, hydratedAuthUser)) ??
    (await waitForUserDoc(context, hydratedAuthUser));
  if (!user) {
    throw new Error("Failed to refresh converted anonymous user");
  }
  await commitCurrentUser(context, {
    user,
    authUserId: hydratedAuthUser.uid,
  });
  return {
    ...user,
    isNewUser: false,
  };
}

async function finishEmailPasswordSignIn(
  context: FinishSignInContext,
  authUser: AuthUser & { accessToken?: string },
  method: "login" | "signup",
  clientTimeZone = getClientTimeZone(),
) {
  const { userStorage, userInitialization } = context;
  const isNewUser = method === "signup" || isRecentlyCreatedAuthUser(authUser);
  await userInitialization.initializeOnce({
    userId: authUser.uid,
    accessToken: authUser.accessToken ?? undefined,
    clientTimeZone,
  });
  const user = await userStorage.getUser(authUser.uid);
  if (!user) {
    throw new Error("Failed to get user");
  }
  await redirectNewUser(context, {
    isNewUser,
    tabId: context.callingTabId,
    user,
  });
  context.authSession.setAuthUser(authUser);
  await commitCurrentUser(context, {
    user,
    authUserId: authUser.uid,
  });
  return {
    ...user,
    isNewUser,
  };
}
