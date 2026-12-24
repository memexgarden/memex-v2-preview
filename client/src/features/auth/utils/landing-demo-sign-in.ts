import { Effect } from "effect";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import {
  LANDING_DEMO_DEFAULT_SLUG,
  isDemoUserId,
} from "@app/common/features/demo-mode/types";
import { createInitialOnboardingPath } from "@app/common/features/core/utils/onboarding/onboarding-path";
import type { UserDoc } from "@app/common/features/users/types";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import { commitCurrentUserEffect } from "./commit-current-user";
import { getCurrentUser } from "./get-current-user";
import type { HydrationContext } from "./hydrate-current-user";
import type { AuthOperationContext } from "./operation-context";
import { readUserDocEffect, waitForUserDocEffect } from "./read-user-doc";
import { watchSignIn } from "./require-sign-in-account";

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

const call = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (error) => error });

/**
 * Takes the full account that is signed in, or signs in to the demo account.
 * Fails when another account or a sign-out comes before the last step.
 */
export function ensureLandingDemoUser(
  context: HydrationContext & Pick<AuthOperationContext, "cloudFunctions">,
): Effect.Effect<UserDoc, unknown> {
  const { auth, authSession } = context;
  return Effect.gen(function* () {
    const requireAccountOf = watchSignIn(authSession);
    const existingAuthUser = yield* call(() => auth.getCurrentUser());
    if (
      existingAuthUser &&
      !existingAuthUser.isAnonymous &&
      !isDemoUserId(existingAuthUser.uid)
    ) {
      const existingUser = yield* call(() => getCurrentUser(context, false));
      if (!existingUser) {
        return yield* Effect.fail(
          new Error("Current user profile is unavailable"),
        );
      }
      return existingUser;
    }
    let authUser = existingAuthUser;
    if (!authUser || !isDemoUserId(authUser.uid)) {
      const session = yield* call(() =>
        createLandingDemoSession(context, { slug: LANDING_DEMO_DEFAULT_SLUG }),
      );
      // The demo session must not replace an account that signed in meanwhile.
      const latestAuthUser = yield* call(() => auth.getCurrentUser());
      if (latestAuthUser?.uid !== existingAuthUser?.uid) {
        return yield* Effect.fail(new AccountChangedError());
      }
      authUser = yield* call(() => auth.loginWithCustomToken(session));
    }
    const demoAuthUser = authUser;
    const requireSameAccount = requireAccountOf(demoAuthUser.uid);
    const user =
      (yield* readUserDocEffect(context, demoAuthUser)) ??
      (yield* waitForUserDocEffect(context, demoAuthUser));
    yield* requireSameAccount;
    if (!user) {
      return yield* Effect.fail(
        new Error("Landing demo user profile is unavailable"),
      );
    }
    yield* commitCurrentUserEffect(context, {
      user,
      signal: authSession.profileSignal(user.id),
    });
    yield* requireSameAccount;
    return user;
  });
}

export function startLandingDemoConversionOnboarding(
  context: Pick<
    AuthOperationContext,
    "auth" | "authSession" | "userStorage" | "currentUser" | "events"
  >,
  params: {
    expectedUserId: string;
  },
): Effect.Effect<UserDoc, unknown> {
  const { auth, authSession, userStorage } = context;
  return Effect.gen(function* () {
    const requireAccountOf = watchSignIn(authSession);
    const expectedUserId = params.expectedUserId.trim();
    const authUser = yield* call(() => auth.getCurrentUser());
    if (!expectedUserId || authUser?.uid !== expectedUserId) {
      return yield* Effect.fail(
        new Error("Landing demo conversion user does not match"),
      );
    }
    if (authUser.isAnonymous) {
      return yield* Effect.fail(
        new Error("Landing demo user must sign up before onboarding"),
      );
    }
    const requireSameAccount = requireAccountOf(authUser.uid);
    const user = yield* call(() => userStorage.getUser(authUser.uid));
    yield* requireSameAccount;
    if (!user) {
      return yield* Effect.fail(
        new Error("Landing demo conversion profile is unavailable"),
      );
    }
    const onboardingPath = createInitialOnboardingPath();
    yield* call(() => userStorage.updateUser(authUser.uid, { onboardingPath }));
    yield* requireSameAccount;
    const convertedUser: UserDoc = { ...user, onboardingPath };
    yield* commitCurrentUserEffect(context, {
      user: convertedUser,
      signal: authSession.profileSignal(authUser.uid),
    });
    yield* requireSameAccount;
    return convertedUser;
  });
}
