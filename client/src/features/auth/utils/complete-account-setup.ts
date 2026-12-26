import { Effect } from "effect";
import type { UserDoc } from "@app/common/features/users/types";
import { hasMemexExtensionInjection } from "@/features/core/utils/has-extension-injection";
import { getNativeHostEnvironment } from "@/features/core/utils/host-environment";
import { getMemexWebRuntimeConfig } from "@/features/core/utils/api-url";
import { MEMEX_ADMIN_SETTINGS_PATH } from "@app/common/features/core/utils/public-endpoints";
import { HOSTED_MEMEX_PUBLIC_ORIGIN } from "@app/common/features/self-hosting/types";
import type { AuthBackgroundRemoteInterface } from "../logic/types";
import {
  convertLandingDemoUser,
  type LandingDemoConversionRecord,
} from "./landing-demo-conversion";
import {
  resolvePostAuthTarget,
  resolvePostAuthUserEffect,
} from "./post-auth-routing";

const call = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (error) => error });

/**
 * Finishes the account of a new session: claims the previewed Twitter account,
 * converts a landing demo user and stores the notice for the dashboard. Gives
 * the user and the page to open. The writes belong to the sign-in, so they
 * finish also when the page closes.
 */
export function completeAccountSetup({
  inputs,
  params,
  landingDemoConversion,
}: {
  inputs: {
    auth: AuthBackgroundRemoteInterface;
    search: string;
    postAuthTarget: string;
    onboardingPath: string;
    dashboardPostAuthTarget: string;
    previewTwitterHandle: string | null;
    isLandingDemoSignupConversion: boolean;
  };
  params?: { isNewUser?: boolean; user?: UserDoc | null };
  landingDemoConversion: LandingDemoConversionRecord;
}): Effect.Effect<{ user: UserDoc; target: string }, unknown> {
  const {
    auth,
    search,
    onboardingPath,
    dashboardPostAuthTarget,
    previewTwitterHandle,
  } = inputs;
  return Effect.gen(function* () {
    let target = inputs.postAuthTarget;
    let didClaimPreviewTwitterAccount = false;
    if (previewTwitterHandle) {
      const claimResult = yield* call(() =>
        auth.claimTwitterBotAccount({
          expectedTwitterHandle: previewTwitterHandle,
          expectedUserId: params?.user?.id,
        }),
      );
      if (claimResult.reason === "handle-mismatch") {
        yield* call(() =>
          auth.storeTwitterClaimDashboardNotice({
            kind: "handle-mismatch",
            expectedTwitterHandle: previewTwitterHandle,
            authenticatedTwitterHandle: claimResult.twitterHandle ?? null,
          }),
        );
        target = params?.isNewUser ? onboardingPath : dashboardPostAuthTarget;
      } else if (claimResult.claimed) {
        didClaimPreviewTwitterAccount = true;
      }
    }
    let user = params?.user ?? null;
    if (user == null || didClaimPreviewTwitterAccount) {
      user = yield* resolvePostAuthUserEffect({
        auth,
        expectOnboardingPath: params?.isNewUser === true,
      });
    }
    if (!user) {
      return yield* Effect.fail(
        new Error(
          "Authenticated user profile could not be loaded after sign-in",
        ),
      );
    }
    if (inputs.isLandingDemoSignupConversion) {
      const convertedUser = yield* convertLandingDemoUser({
        auth,
        record: landingDemoConversion,
        search,
      });
      if (convertedUser) {
        user = convertedUser;
        target = onboardingPath;
      }
    }
    const signedInUser = user;
    if (!isInstanceNavigationTarget(target)) {
      target = resolvePostAuthTarget({
        user,
        requestedTarget: target,
        onboardingTarget: onboardingPath,
        onboardingRuntime: {
          platform:
            typeof window !== "undefined" &&
            getNativeHostEnvironment(window)?.presentation === "touch"
              ? "mobile"
              : "desktop",
          extensionInstalled: hasMemexExtensionInjection(),
        },
        dashboardTarget: dashboardPostAuthTarget,
        isNewUser: params?.isNewUser,
      });
    }
    if (didClaimPreviewTwitterAccount) {
      yield* call(() =>
        auth.storeTwitterClaimDashboardNotice({
          kind: "claimed",
          displayName: signedInUser.name ?? null,
        }),
      );
    }
    return { user: signedInUser, target };
  }).pipe(Effect.uninterruptible);
}

function isInstanceNavigationTarget(target: string): boolean {
  const instance = getMemexWebRuntimeConfig();
  return (
    instance != null &&
    instance.publicOrigin !== HOSTED_MEMEX_PUBLIC_ORIGIN &&
    (target === "/get-started" || target === MEMEX_ADMIN_SETTINGS_PATH)
  );
}
