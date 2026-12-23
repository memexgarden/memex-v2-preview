import type {
  OnboardingActionEvent,
  OnboardingSubstepId,
} from "@app/common/features/onboarding/types";
import {
  isOnboardingMemexWikipediaUrl,
  isOnboardingRedditUrl,
  isOnboardingTikTokUrl,
  isOnboardingTutorialUrl as isKnownOnboardingTutorialUrl,
  isOnboardingTwitterUrl,
  isOnboardingYoutubeUrl,
} from "@app/common/features/core/utils/onboarding/onboarding-tutorial-urls";

type PendingSelector = {
  metadata: Record<string, unknown>;
  targetContentId: string;
};

export function resolveOnboardingSubstepIdForAction(params: {
  action: OnboardingActionEvent["kind"];
  url: string;
}): OnboardingSubstepId | null {
  if (params.action === "open-search") {
    return isKnownOnboardingTutorialUrl(params.url) ? "open-search" : null;
  }

  if (isOnboardingMemexWikipediaUrl(params.url)) {
    if (params.action === "save-page") {
      return "save-page-web";
    }
    if (params.action === "tag-page") {
      return "tag-page-web";
    }
    if (params.action === "save-image") {
      return "annotation-web-save-image";
    }
  }

  if (isOnboardingYoutubeUrl(params.url)) {
    if (params.action === "save-page") {
      return "save-page-youtube";
    }
  }

  if (isOnboardingTwitterUrl(params.url)) {
    return params.action === "save-page" ? "save-tweet" : null;
  }

  if (isOnboardingRedditUrl(params.url)) {
    if (params.action === "save-page") {
      return "save-reddit-feed-post";
    }
  }

  if (isOnboardingTikTokUrl(params.url)) {
    if (params.action === "save-page") {
      return "save-page-tiktok";
    }
  }

  return null;
}

export function resolveOnboardingSummarizeSubstepId(
  url: string,
): OnboardingSubstepId | null {
  if (isOnboardingYoutubeUrl(url)) {
    return "summarize-youtube";
  }

  if (isOnboardingMemexWikipediaUrl(url)) {
    return "summarize-web";
  }

  if (isOnboardingTwitterUrl(url)) {
    return "summarize-twitter-video";
  }

  return null;
}

export function resolveOnboardingSubstepIdsForPendingSelectors(params: {
  newSelectors: PendingSelector[];
  getTargetUrl: (targetContentId: string) => string | null | undefined;
}): OnboardingSubstepId[] {
  const substepIds = new Set<OnboardingSubstepId>();

  for (const selector of params.newSelectors) {
    const selectorType =
      typeof selector.metadata.selector_type === "string"
        ? selector.metadata.selector_type
        : null;

    if (selectorType === "text_selector") {
      const targetUrl = params.getTargetUrl(selector.targetContentId);
      if (!targetUrl) {
        continue;
      }

      let substepId: OnboardingSubstepId | null = null;
      if (isOnboardingMemexWikipediaUrl(targetUrl)) {
        substepId = "annotation-web-highlight";
      }

      if (substepId) {
        substepIds.add(substepId);
      }
      continue;
    }

    if (selectorType === "media_range") {
      const startTime =
        typeof selector.metadata.start_time === "number"
          ? selector.metadata.start_time
          : null;
      const endTime =
        typeof selector.metadata.end_time === "number"
          ? selector.metadata.end_time
          : null;

      if (startTime != null && endTime == null) {
        substepIds.add("timestamp-note");
        continue;
      }

      if (startTime != null && endTime != null && endTime > startTime) {
        substepIds.add("range-note");
      }
      continue;
    }

    if (selectorType === "video_screenshot") {
      substepIds.add("snapshot-note");
    }
  }

  return [...substepIds];
}
