import { resolveGenericOnboardingContentTypeFromUrl } from "@app/common/features/core/utils/onboarding/onboarding-content-types";
import type {
  OnboardingResolvedStep,
  OnboardingStepId,
} from "@app/common/features/onboarding/types";
import {
  doesCurrentPageMatchTutorialUrl,
  type TutorialStepId,
} from "../utils/tutorial-pages";

export function getDisplayStepForPage(params: {
  currentStepId: TutorialStepId | null;
  tutorialStepIds: TutorialStepId[];
  steps: Partial<Record<OnboardingStepId, OnboardingResolvedStep>>;
  currentHref: string;
}): TutorialStepId | null {
  const pageContentType = resolveGenericOnboardingContentTypeFromUrl(
    params.currentHref,
  );
  const explicitPageStepId =
    pageContentType == null
      ? null
      : params.tutorialStepIds.find(
          (stepId) => params.steps[stepId]?.contentType === pageContentType,
        );
  if (explicitPageStepId) {
    return explicitPageStepId;
  }
  if (
    params.currentStepId != null &&
    isOnDisplayTutorialPage({
      currentHref: params.currentHref,
      displayStep: params.steps[params.currentStepId] ?? null,
    })
  ) {
    return params.currentStepId;
  }
  const pageStepId =
    params.tutorialStepIds.find((stepId) => {
      const step = params.steps[stepId];
      if (!step) {
        return false;
      }

      if (
        doesCurrentPageMatchTutorialUrl({
          currentHref: params.currentHref,
          tutorialUrl: step.url,
        })
      ) {
        return true;
      }

      return step.substeps.some((substep) =>
        doesCurrentPageMatchTutorialUrl({
          currentHref: params.currentHref,
          tutorialUrl: substep.url,
        }),
      );
    }) ?? null;

  if (pageStepId != null) {
    return pageStepId;
  }

  return params.currentStepId;
}

export function hasVisibleTutorialSubsteps(
  step: OnboardingResolvedStep | null | undefined,
): boolean {
  return (step?.substeps.length ?? 0) > 0;
}

export function isOnDisplayTutorialPage(params: {
  currentHref: string;
  displayStep: OnboardingResolvedStep | null;
}): boolean {
  if (!params.displayStep) {
    return false;
  }

  if (
    params.displayStep.url != null &&
    doesCurrentPageMatchTutorialUrl({
      currentHref: params.currentHref,
      tutorialUrl: params.displayStep.url,
    })
  ) {
    return true;
  }

  return params.displayStep.substeps.some(
    (substep) =>
      substep.url != null &&
      doesCurrentPageMatchTutorialUrl({
        currentHref: params.currentHref,
        tutorialUrl: substep.url,
      }),
  );
}
