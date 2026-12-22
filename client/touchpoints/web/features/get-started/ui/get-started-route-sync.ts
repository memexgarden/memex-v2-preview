import { Effect } from "effect";
import { buildLandingDemoPricingPath } from "@app/common/features/core/utils/demo-mode/landing-demo-routing";
import { buildAuthRedirectPath } from "@/features/auth/types";
import {
  getGetStartedHashForStep,
  isGetStartedOnboardingStep,
} from "./get-started-helpers";
import type { GetStartedPageLogicDependencies } from "./get-started-types";
import type { GetStartedView } from "./get-started-view";

export function redirectUnauthenticatedUser(
  inputs: GetStartedPageLogicDependencies,
): void {
  if (inputs.context.globalState.hasAuthSession !== false) return;
  inputs.navigate(
    buildAuthRedirectPath({
      pathname: "/get-started",
      search: inputs.location.search,
    }),
    { replace: true },
  );
}

/** Makes the URL agree with the onboarding step, or leaves the page when the user has no step here. */
export function syncGetStartedRoute({
  view,
  inputs,
  showLastQuestionPage,
  openDashboard,
}: {
  view: GetStartedView;
  inputs: GetStartedPageLogicDependencies;
  showLastQuestionPage: () => void;
  openDashboard: (path: string) => Effect.Effect<void, unknown>;
}): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const path = view.onboardingPath;
    if (!path) return;
    if (view.shouldRouteLandingDemoConversionToPricing) {
      inputs.navigate(buildLandingDemoPricingPath(), {
        replace: true,
      });
      return;
    }
    if (view.shouldRedirectGetStartedToDashboard) {
      yield* openDashboard(view.dashboardPath);
      return;
    }
    if (
      !view.isMobile &&
      !view.extensionInstalled &&
      path.progress.questionnaire != null
    ) {
      showLastQuestionPage();
      return;
    }
    if (view.requestedHashStepId != null) {
      const expectedHash = getGetStartedHashForStep(view.requestedHashStepId);
      if (inputs.location.hash !== expectedHash) {
        inputs.navigate(
          {
            pathname: "/get-started",
            search: inputs.location.search,
            hash: expectedHash,
          },
          { replace: true },
        );
      }
      return;
    }
    if (!isGetStartedOnboardingStep(view.currentOnboardingStepId)) {
      const tutorialUrl = view.getExtensionTutorialUrl(path);
      if (tutorialUrl != null) {
        window.location.assign(tutorialUrl);
        return;
      }
      if (
        view.extensionInstalled &&
        path.status === "in_progress" &&
        path.progress.onboarding_complete == null &&
        path.progress["extension-tutorial-started"] == null &&
        view.isExtensionOnboarding
      ) {
        return;
      }
      yield* openDashboard(view.dashboardPath);
      return;
    }
    const expectedHash = getGetStartedHashForStep(view.stepId);
    if (inputs.location.hash !== expectedHash) {
      inputs.navigate(
        {
          pathname: "/get-started",
          search: inputs.location.search,
          hash: expectedHash,
        },
        { replace: true },
      );
    }
  });
}
