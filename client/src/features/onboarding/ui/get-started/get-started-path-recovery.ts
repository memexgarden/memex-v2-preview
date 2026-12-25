import { Effect } from "effect";
import { createInitialOnboardingPath } from "@app/common/features/core/utils/onboarding/onboarding-path";
import type { OnboardingRuntimeContext } from "@app/common/features/onboarding/types";
import type { GetStartedPageLogicDependencies } from "./get-started-types";
import type { CurrentUser } from "./get-started-view";
import { tryStep } from "./get-started-helpers";

/** Loads or creates the onboarding path of a signed-in user whose profile has none. */
export function recoverOnboardingPath({
  currentUser,
  context,
  getRuntime,
  isCurrentUser,
}: {
  currentUser: CurrentUser;
  context: GetStartedPageLogicDependencies["context"];
  getRuntime: () => OnboardingRuntimeContext;
  isCurrentUser: () => boolean;
}): Effect.Effect<void, unknown> {
  const { bgModules, globalLogic } = context;
  const applyUser = (user: CurrentUser): void => {
    if (isCurrentUser()) globalLogic.acceptAuthenticatedUser(user);
  };
  return Effect.gen(function* () {
    const refreshedUser = yield* tryStep(() =>
      bgModules.auth.refreshCurrentUser(),
    );
    if (refreshedUser?.onboardingPath != null) {
      applyUser(refreshedUser);
      return;
    }
    yield* tryStep(() => bgModules.auth.initializeUserFn());
    const initializedUser = yield* tryStep(() =>
      bgModules.auth.refreshCurrentUser(),
    );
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
    yield* tryStep(() =>
      bgModules.onboarding.saveCurrentOnboardingPath(recoveredPath, {
        expectedUserId: currentUser.id,
      }),
    );
    applyUser({ ...currentUser, onboardingPath: recoveredPath });
  }).pipe(
    Effect.tapError((error) =>
      Effect.sync(() =>
        console.error(
          "Failed to recover onboarding path while loading get-started",
          error,
        ),
      ),
    ),
  );
}
