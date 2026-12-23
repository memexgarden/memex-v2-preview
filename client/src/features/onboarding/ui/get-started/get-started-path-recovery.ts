import { createInitialOnboardingPath } from "@app/common/features/core/utils/onboarding/onboarding-path";
import type { OnboardingRuntimeContext } from "@app/common/features/onboarding/types";
import type { GetStartedPageLogicDependencies } from "./get-started-types";
import type { CurrentUser } from "./get-started-view";

/** Loads or creates the onboarding path of a signed-in user whose profile has none. */
export async function recoverOnboardingPath({
  currentUser,
  context,
  getRuntime,
  isCurrentUser,
}: {
  currentUser: CurrentUser;
  context: GetStartedPageLogicDependencies["context"];
  getRuntime: () => OnboardingRuntimeContext;
  isCurrentUser: () => boolean;
}): Promise<void> {
  const { bgModules, globalLogic } = context;
  const applyUser = (user: CurrentUser | null): void => {
    if (!user || !isCurrentUser()) return;
    globalLogic.acceptAuthenticatedUser(user);
  };
  try {
    const refreshedUser = await bgModules.auth.refreshCurrentUser();
    if (refreshedUser?.onboardingPath != null) {
      applyUser(refreshedUser);
      return;
    }
    await bgModules.auth.initializeUserFn();
    const initializedUser = await bgModules.auth.refreshCurrentUser();
    if (initializedUser?.onboardingPath != null) {
      applyUser(initializedUser);
      return;
    }
    const { platform, extensionInstalled } = getRuntime();
    const recoveredPath = createInitialOnboardingPath({
      now: new Date().toISOString(),
      platform,
      userId: currentUser.id,
      extensionInstalled,
    });
    await bgModules.onboarding.saveCurrentOnboardingPath(recoveredPath, {
      expectedUserId: currentUser.id,
    });
    applyUser({ ...currentUser, onboardingPath: recoveredPath });
  } catch (error) {
    console.error(
      "Failed to recover onboarding path while loading get-started",
      error,
    );
    throw error;
  }
}
