import {
  EXTENSION_ONBOARDING_QUERY_PARAM,
  EXTENSION_ONBOARDING_STARTED_PROGRESS_ID,
} from "@app/common/features/core/utils/onboarding/extension-onboarding-progress";
import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";
import { getMemexUrl, isMemexUrl } from "@/features/core/utils/memex-url-utils";
import { commitCurrentUser } from "./commit-current-user";
import { refreshCurrentUser } from "./get-current-user";
import type { HydrationContext } from "./hydrate-current-user";

export function isExtensionOnboardingEntryUrl(url: string): boolean {
  try {
    return (
      new URL(url).searchParams.get(EXTENSION_ONBOARDING_QUERY_PARAM) === "1"
    );
  } catch {
    return false;
  }
}

/**
 * Records in the onboarding path that the extension is there, and gives the
 * page where the user continues.
 */
export async function resolveOnboardingHandoff(
  context: HydrationContext,
): Promise<{
  url: string | null;
  keepGetStartedTab: boolean;
}> {
  const user = await refreshCurrentUser(context);
  const onboardingPath = user?.onboardingPath;
  if (!user || !onboardingPath) {
    return {
      url: getMemexUrl(`/get-started?${EXTENSION_ONBOARDING_QUERY_PARAM}=1`),
      keepGetStartedTab: true,
    };
  }
  const now = new Date().toISOString();
  const { syncOnboardingExtensionState } =
    await import("@app/common/features/core/utils/onboarding/onboarding-flow");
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
  const didSync = JSON.stringify(syncedPath) !== JSON.stringify(onboardingPath);
  if (didSync) {
    await context.userStorage.updateUser(user.id, {
      onboardingPath: syncedPath,
    });
    const syncedUser = {
      ...user,
      onboardingPath: syncedPath,
    };
    await commitCurrentUser(context, {
      user: syncedUser,
    });
  }
  const nextPath = didSync ? syncedPath : onboardingPath;
  return {
    url: await resolveOnboardingPathUrl(nextPath),
    keepGetStartedTab: shouldKeepGetStartedTab(nextPath),
  };
}

async function resolveOnboardingPathUrl(
  path: OnboardingPathDoc,
): Promise<string | null> {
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
