import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import {
  LANDING_DEMO_DEFAULT_SLUG,
  isDemoUserId,
} from "@app/common/features/demo-mode/types";
import { createInitialOnboardingPath } from "@app/common/features/core/utils/onboarding/onboarding-path";
import type { UserDoc } from "@app/common/features/users/types";
import { commitCurrentUser } from "./commit-current-user";
import { getCurrentUser } from "./get-current-user";
import type { HydrationContext } from "./hydrate-current-user";
import type { AuthOperationContext } from "./operation-context";
import { readUserDoc, waitForUserDoc } from "./read-user-doc";

export async function createLandingDemoSession(
  { cloudFunctions }: Pick<AuthOperationContext, "cloudFunctions">,
  params: {
    slug: string;
  },
): Promise<AuthSessionPayload> {
  const result = await cloudFunctions.callFunction(
    "create-landing-demo-session",
    {
      slug: params.slug,
    },
  );
  return result.session;
}

export async function ensureLandingDemoUser(
  context: HydrationContext & Pick<AuthOperationContext, "cloudFunctions">,
): Promise<UserDoc> {
  const { auth } = context;
  const existingAuthUser = await auth.getCurrentUser();
  if (
    existingAuthUser &&
    !existingAuthUser.isAnonymous &&
    !isDemoUserId(existingAuthUser.uid)
  ) {
    const existingUser = await getCurrentUser(context, false);
    if (!existingUser) {
      throw new Error("Current user profile is unavailable");
    }
    return existingUser;
  }
  const authUser = isDemoUserId(existingAuthUser?.uid)
    ? existingAuthUser!
    : await auth.loginWithCustomToken(
        await createLandingDemoSession(context, {
          slug: LANDING_DEMO_DEFAULT_SLUG,
        }),
      );
  const user =
    (await readUserDoc(context, authUser)) ??
    (await waitForUserDoc(context, authUser));
  if (!user) {
    throw new Error("Landing demo user profile is unavailable");
  }
  await commitCurrentUser(context, {
    user,
    authUserId: user.id,
  });
  return user;
}

export async function startLandingDemoConversionOnboarding(
  context: Pick<
    AuthOperationContext,
    "auth" | "authSession" | "userStorage" | "currentUser" | "events"
  >,
  params: {
    expectedUserId: string;
  },
): Promise<UserDoc> {
  const { auth, userStorage } = context;
  const expectedUserId = params.expectedUserId.trim();
  const authUser = await auth.getCurrentUser();
  if (!expectedUserId || authUser?.uid !== expectedUserId) {
    throw new Error("Landing demo conversion user does not match");
  }
  if (authUser.isAnonymous) {
    throw new Error("Landing demo user must sign up before onboarding");
  }
  const user = await userStorage.getUser(authUser.uid);
  if (!user) {
    throw new Error("Landing demo conversion profile is unavailable");
  }
  const onboardingPath = createInitialOnboardingPath();
  await userStorage.updateUser(authUser.uid, {
    onboardingPath,
  });
  const convertedUser: UserDoc = {
    ...user,
    onboardingPath,
  };
  await commitCurrentUser(context, {
    user: convertedUser,
    authUserId: authUser.uid,
  });
  return convertedUser;
}
