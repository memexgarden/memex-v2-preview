import {
  isOnboardingLinkedInUrl,
  isOnboardingMemexDomainUrl,
  isOnboardingMemexWikipediaUrl,
  isOnboardingRedditUrl,
  isOnboardingTikTokUrl,
  isOnboardingTwitterUrl,
  isOnboardingYoutubeUrl,
} from "@app/common/features/core/utils/onboarding/onboarding-tutorial-urls";
import {
  doesUrlMatchGenericOnboardingContentType,
  isGenericOnboardingContentType,
  resolveGenericOnboardingContentTypeFromUrl,
} from "@app/common/features/core/utils/onboarding/onboarding-content-types";
import { getOnboardingContentTypeForStepId } from "@app/common/features/core/utils/onboarding/onboarding-flow-definitions";
import { getOnboardingStepEntryUrl } from "@app/common/features/core/utils/onboarding/onboarding-flow";
import type {
  OnboardingContentStepId,
  OnboardingPathDoc,
  OnboardingResolvedStep,
  OnboardingStepId,
} from "@app/common/features/onboarding/types";
import { getMemexUrl } from "@/features/core/utils/memex-url-utils";

export const ONBOARDING_RUNTIME = {
  platform: "desktop" as const,
  extensionInstalled: true,
};

export type TutorialStepId = OnboardingContentStepId | "search";

export function isTutorialStepId(
  stepId: OnboardingStepId | null,
): stepId is TutorialStepId {
  return (
    stepId != null &&
    (getOnboardingContentTypeForStepId(stepId) != null || stepId === "search")
  );
}

export function getOnboardingTutorialUrlForRuntime(url: string): string {
  if (!isOnboardingMemexDomainUrl(url)) {
    return url;
  }
  const parsedUrl = new URL(url);
  return getMemexUrl(
    `${parsedUrl.pathname}${parsedUrl.search}${parsedUrl.hash}`,
  );
}

/** The page to open for a step, or null when the current page shows the step. */
export function getTutorialStepNavigationUrl({
  path,
  targetStepId,
  currentHref,
}: {
  path: OnboardingPathDoc;
  targetStepId: TutorialStepId;
  currentHref: string;
}): string | null {
  const targetUrl = getOnboardingStepEntryUrl(
    path,
    targetStepId,
    ONBOARDING_RUNTIME,
  );
  const targetContentType =
    targetUrl == null
      ? null
      : resolveGenericOnboardingContentTypeFromUrl(targetUrl);
  const currentContentType =
    resolveGenericOnboardingContentTypeFromUrl(currentHref);
  if (
    targetUrl != null &&
    ((targetContentType != null && currentContentType !== targetContentType) ||
      !doesCurrentPageMatchTutorialUrl({
        currentHref,
        tutorialUrl: targetUrl,
      }))
  ) {
    return getOnboardingTutorialUrlForRuntime(targetUrl);
  }
  return null;
}

/** The section of the get started page that shows a step outside the tutorial. */
export function getGetStartedSection(
  stepId: OnboardingStepId | null,
): string | null | undefined {
  const fragmentByStepId: Partial<Record<OnboardingStepId, string>> = {
    "integrations-handoff": "integrations",
    "mobile-app-share": "mobile-app",
  };
  return stepId == null ? null : fragmentByStepId[stepId];
}

/** The substep that a one-substep card shows: the viewed one, else the first unfinished one. */
export function getViewedSubstepIndex(
  substeps: OnboardingResolvedStep["substeps"],
  viewedIndex: number | null,
): number {
  if (viewedIndex != null) {
    return Math.min(viewedIndex, substeps.length - 1);
  }
  const firstUnfinishedIndex = substeps.findIndex(
    (substep) => substep.status !== "completed",
  );
  return firstUnfinishedIndex >= 0 ? firstUnfinishedIndex : substeps.length - 1;
}

export function doesCurrentPageMatchTutorialUrl(params: {
  currentHref: string;
  tutorialUrl: string | null;
}): boolean {
  if (!params.tutorialUrl) {
    return false;
  }

  const genericContentType = resolveGenericOnboardingContentTypeFromUrl(
    params.tutorialUrl,
  );
  if (
    genericContentType != null &&
    isGenericOnboardingContentType(genericContentType)
  ) {
    return doesUrlMatchGenericOnboardingContentType({
      url: params.currentHref,
      contentType: genericContentType,
    });
  }

  const isDirectPrefixMatch = params.currentHref
    .trim()
    .toLowerCase()
    .startsWith(params.tutorialUrl.trim().toLowerCase());
  if (isDirectPrefixMatch) {
    return true;
  }

  // Memex pages run on the runtime origin (e.g. localhost), so they match by path.
  if (isOnboardingMemexDomainUrl(params.tutorialUrl)) {
    return isSameMemexPagePath(params.currentHref, params.tutorialUrl);
  }

  if (isOnboardingMemexWikipediaUrl(params.tutorialUrl)) {
    return isOnboardingMemexWikipediaUrl(params.currentHref);
  }
  if (isOnboardingYoutubeUrl(params.tutorialUrl)) {
    return isOnboardingYoutubeUrl(params.currentHref);
  }
  if (isOnboardingTwitterUrl(params.tutorialUrl)) {
    return isOnboardingTwitterUrl(params.currentHref);
  }
  if (isOnboardingRedditUrl(params.tutorialUrl)) {
    return isOnboardingRedditUrl(params.currentHref);
  }
  if (isOnboardingTikTokUrl(params.tutorialUrl)) {
    return isOnboardingTikTokUrl(params.currentHref);
  }
  if (isOnboardingLinkedInUrl(params.tutorialUrl)) {
    return isOnboardingLinkedInUrl(params.currentHref);
  }

  return false;
}

function isSameMemexPagePath(
  currentHref: string,
  tutorialUrl: string,
): boolean {
  try {
    const currentUrl = new URL(currentHref);
    const runtimeUrl = new URL(getOnboardingTutorialUrlForRuntime(tutorialUrl));
    return (
      currentUrl.origin === runtimeUrl.origin &&
      currentUrl.pathname.replace(/\/$/, "") ===
        runtimeUrl.pathname.replace(/\/$/, "")
    );
  } catch {
    return false;
  }
}
