import { resolveOnboardingFlowTargetFromUrl } from "@/features/onboarding/flow-definitions";
import { hasMemexExtensionInjection } from "@/features/auth/utils/has-extension-injection";
import { resolveOnboardingState } from "@app/common/features/onboarding/flow";
import { normalizeOnboardingPath } from "@app/common/features/onboarding/utils";
import type { SidebarLogicDependencies } from "./logic-state";

type SidebarUser = SidebarLogicDependencies["globalLogic"]["state"]["user"];

export const resolveSidebarOnboardingState = ({
  user,
  currentUrl,
  isGetStartedPage,
  useMobileActionBarLayout,
  extensionInvalidated,
  pageReadyForStorageOps,
}: {
  user: SidebarUser;
  currentUrl: string;
  isGetStartedPage: boolean;
  useMobileActionBarLayout: boolean;
  extensionInvalidated: boolean | undefined;
  pageReadyForStorageOps: boolean;
}) => {
  const onboardingPath = user?.onboardingPath
    ? normalizeOnboardingPath(user.onboardingPath)
    : null;
  const resolvedOnboarding =
    onboardingPath != null
      ? resolveOnboardingState({
          path: onboardingPath,
          runtime: {
            platform: "desktop",
            extensionInstalled: true,
          },
        })
      : null;
  const firstContentStepId =
    resolvedOnboarding?.stepOrder.find(
      (stepId) => resolvedOnboarding.steps[stepId]?.kind === "content",
    ) ?? null;
  const firstContentType =
    firstContentStepId != null
      ? (resolvedOnboarding?.steps[firstContentStepId]?.contentType ?? null)
      : null;
  const currentFlowTarget = resolveOnboardingFlowTargetFromUrl(currentUrl);
  const isFirstContentStepPage =
    firstContentType != null && firstContentType === currentFlowTarget;
  // The resume overlay renders nothing before the extension tutorial starts or after onboarding completes, so its code loads only in between.
  const shouldLoadOnboardingResumeOverlay =
    onboardingPath?.progress.questionnaire != null &&
    onboardingPath.progress["extension-tutorial-started"] != null &&
    onboardingPath.progress.onboarding_complete == null &&
    hasMemexExtensionInjection();
  const canShowActivationIntro =
    onboardingPath?.status === "in_progress" &&
    onboardingPath.progress["overlay-paused"] == null &&
    onboardingPath.progress.questionnaire != null &&
    onboardingPath.progress["extension-tutorial-started"] != null &&
    onboardingPath.progress.onboarding_complete == null &&
    hasMemexExtensionInjection() &&
    firstContentStepId != null &&
    isFirstContentStepPage &&
    !isGetStartedPage &&
    !useMobileActionBarLayout &&
    !extensionInvalidated &&
    pageReadyForStorageOps;
  return {
    isFirstContentStepPage,
    shouldLoadOnboardingResumeOverlay,
    canShowActivationIntro,
  };
};

/** A request that keeps the sidebar open also overrides a blocked trigger. */
export const isSidebarTriggerBlocked = (params: {
  isTriggerBlockedBySettings: boolean;
  setForceOpen: boolean | undefined;
}): boolean => params.isTriggerBlockedBySettings && !params.setForceOpen;

export const shouldShowActivationIntro = (params: {
  canShowActivationIntro: boolean;
  isTriggerBlockedBySettings: boolean;
  setForceOpen: boolean | undefined;
}): boolean =>
  params.canShowActivationIntro && !isSidebarTriggerBlocked(params);
