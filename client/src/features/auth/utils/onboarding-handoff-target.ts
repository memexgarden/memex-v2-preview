import { Effect } from "effect";
import {
  EXTENSION_ONBOARDING_QUERY_PARAM,
  EXTENSION_ONBOARDING_STARTED_PROGRESS_ID,
} from "@app/common/features/core/utils/onboarding/extension-onboarding-progress";
import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";
import { getMemexUrl, isMemexUrl } from "@/features/core/utils/memex-url-utils";
import { commitCurrentUserEffect } from "./commit-current-user";
import { refreshCurrentUser } from "./get-current-user";
import type { HydrationContext } from "./hydrate-current-user";
import { watchSignIn } from "./require-sign-in-account";

export function isExtensionOnboardingEntryUrl(url: string): boolean {
  try {
    return (
      new URL(url).searchParams.get(EXTENSION_ONBOARDING_QUERY_PARAM) === "1"
    );
  } catch {
    return false;
  }
}

const call = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (error) => error });

/**
 * Records in the onboarding path that the extension is there, and gives the
 * page where the user continues. Fails when another account takes the session.
 */
export function resolveOnboardingHandoff(
  context: HydrationContext,
): Effect.Effect<{ url: string; keepGetStartedTab: boolean }, unknown> {
  const { authSession, userStorage } = context;
  return Effect.gen(function* () {
    const requireAccountOf = watchSignIn(authSession);
    const user = yield* call(() => refreshCurrentUser(context));
    const onboardingPath = user?.onboardingPath;
    if (!user || !onboardingPath) {
      return {
        url: getMemexUrl(`/get-started?${EXTENSION_ONBOARDING_QUERY_PARAM}=1`),
        keepGetStartedTab: true,
      };
    }
    const requireSameAccount = requireAccountOf(user.id);
    const now = new Date().toISOString();
    const { syncOnboardingExtensionState } = yield* call(
      () =>
        import("@app/common/features/core/utils/onboarding/onboarding-flow"),
    );
    const syncedPath = syncOnboardingExtensionState({
      path: onboardingPath,
      extensionInstalled: true,
      now,
    });
    if (
      syncedPath.status === "in_progress" &&
      syncedPath.progress.onboarding_complete == null
    ) {
      syncedPath.progress[EXTENSION_ONBOARDING_STARTED_PROGRESS_ID] ??= now;
    }
    yield* requireSameAccount;
    const didSync =
      JSON.stringify(syncedPath) !== JSON.stringify(onboardingPath);
    if (didSync) {
      yield* call(() =>
        userStorage.updateUser(user.id, { onboardingPath: syncedPath }),
      );
      yield* requireSameAccount;
      yield* commitCurrentUserEffect(context, {
        user: { ...user, onboardingPath: syncedPath },
        signal: authSession.profileSignal(user.id),
      });
    }
    const nextPath = didSync ? syncedPath : onboardingPath;
    const url = yield* call(() => resolveOnboardingPathUrl(nextPath));
    yield* requireSameAccount;
    return { url, keepGetStartedTab: shouldKeepGetStartedTab(nextPath) };
  });
}

async function resolveOnboardingPathUrl(
  path: OnboardingPathDoc,
): Promise<string> {
  if (shouldKeepGetStartedTab(path)) {
    return getMemexUrl(`/get-started?${EXTENSION_ONBOARDING_QUERY_PARAM}=1`);
  }
  if (
    path.status !== "in_progress" ||
    path.progress.onboarding_complete != null
  ) {
    return getMemexUrl("/dashboard");
  }
  const runtime = {
    platform: "desktop" as const,
    extensionInstalled: true,
  };
  const { getCurrentOnboardingStepId, getOnboardingStepEntryUrl } =
    await import("@app/common/features/core/utils/onboarding/onboarding-flow");
  const currentStepId = getCurrentOnboardingStepId(path, runtime);
  const entryUrl = getOnboardingStepEntryUrl(path, currentStepId, runtime);
  if (entryUrl == null) {
    return getMemexUrl("/dashboard");
  }
  const target = new URL(entryUrl, getMemexUrl("/"));
  return isMemexUrl(target.toString())
    ? getMemexUrl(`${target.pathname}${target.search}${target.hash}`)
    : target.toString();
}

function shouldKeepGetStartedTab(path: OnboardingPathDoc): boolean {
  return (
    path.status === "in_progress" &&
    path.progress.onboarding_complete == null &&
    path.progress.questionnaire == null
  );
}
