import type { ShortcutActionId } from "../users/types";
import type { PersistedContentEntityType } from "@app/common/features/content-entity-types/types";

export type OnboardingPlatform = "desktop" | "mobile";
export type OnboardingStatus = "in_progress" | "aborted";

export type OnboardingFeature =
  | "saving-searching-content"
  | "capture-x-posts"
  | "summarize-web-youtube"
  | "integrate-ai-agents"
  | "integrate-obsidian"
  | "mobile-app"
  | "web-highlights"
  | "youtube-notes"
  | "api-mcp";

export type OnboardingContentType = Exclude<
  PersistedContentEntityType,
  "selector" | "pinterest" | "substackPublication"
>;

export type OnboardingSavingTarget =
  OnboardingContentType | "images" | "pdf" | "kindle-highlights";

export type OnboardingIntegration =
  "claude" | "n8n" | "obsidian" | "custom-api-mcp" | "openclaw" | "codex";

export type OnboardingGoal =
  | "doomscrolling-to-inspiration"
  | "second-brain-for-ai-agents"
  | "adhd-structure-without-organisation"
  | "capturing-study-readings"
  | "sharing-research-with-others"
  | "capturing-leads-and-opportunities"
  | "learning-faster-with-summaries-and-chat"
  | "something-else";

export type OnboardingContentStepId = `content-${OnboardingContentType}`;

export type OnboardingStepId =
  | "questionnaire"
  | "desktop-install-extension"
  | OnboardingContentStepId
  | "search"
  | "mobile-app-share"
  | "integrations-handoff";

export type OnboardingTutorialStepIcon =
  "heartEmpty" | "bookmark" | "hashtag" | "searchIcon" | "memexLogo";

export type OnboardingSubstepId =
  | `save-content-${OnboardingContentType}`
  | "save-page-youtube"
  | "save-page-web"
  | "tag-page-web"
  | "save-reddit-feed-post"
  | "save-page-tiktok"
  | "open-search"
  | "search-terms"
  | "search-modes"
  | "search-ask"
  | "annotation-web-highlight"
  | "annotation-web-save-image"
  | "ask-ai-about-sections-web"
  | "save-tweet"
  | "bookmark-tweet"
  | "like-tweet"
  | "retweet-tweet"
  | "timestamp-note"
  | "range-note"
  | "snapshot-note"
  | "show-transcript-youtube"
  | "summarize-twitter-video"
  | "summarize-youtube"
  | "summarize-web";

export type OnboardingJourneyStepId =
  OnboardingStepId | "onboarding_complete" | "pricing";

type OnboardingProgressId = OnboardingJourneyStepId | OnboardingSubstepId;
export type OnboardingOverlayProgressId = "overlay-paused";
export type OnboardingPersistedProgressId =
  | OnboardingProgressId
  | OnboardingOverlayProgressId
  | "extension-tutorial-started";

export interface OnboardingQuestionnaire {
  features: OnboardingFeature[];
  savingTargets: OnboardingSavingTarget[];
  integrations: OnboardingIntegration[];
  customIntegrationText: string | null;
  goals?: OnboardingGoal[];
  customGoalText?: string | null;
  customSavingTargetText?: string | null;
}

export interface OnboardingPathDoc {
  version: 3;
  status: OnboardingStatus;
  questionnaire: OnboardingQuestionnaire;
  progress: Partial<Record<OnboardingPersistedProgressId, string>>;
}

export interface OnboardingFlowStep {
  id: OnboardingSubstepId;
  title: string;
  description: string;
  url: string | null;
  contentType: OnboardingContentType | null;
  icon?: OnboardingTutorialStepIcon;
  hotkey?: ShortcutActionId;
  optional?: boolean;
}

export interface OnboardingResolvedSubstep extends OnboardingFlowStep {
  stepId: OnboardingStepId;
  status: "completed" | "in_progress" | "upcoming";
  completedAt?: string;
}

export interface OnboardingResolvedStep {
  id: OnboardingStepId;
  title: string;
  subtitle: string;
  kind:
    | "questionnaire"
    | "install"
    | "content"
    | "search"
    | "mobile"
    | "integrations";
  url: string | null;
  contentType?: OnboardingContentType;
  status: "completed" | "in_progress" | "upcoming";
  completedAt?: string;
  substeps: OnboardingResolvedSubstep[];
}

export interface OnboardingResolvedState {
  stepOrder: OnboardingStepId[];
  currentStepId: OnboardingStepId | null;
  steps: Partial<Record<OnboardingStepId, OnboardingResolvedStep>>;
}

export type OnboardingRuntimeContext = {
  platform: OnboardingPlatform;
  extensionInstalled: boolean;
};

export type OnboardingQuestionnaireValidationResult = {
  isValid: boolean;
  errors: Partial<
    Record<
      | "features"
      | "savingTargets"
      | "integrations"
      | "customIntegrationText"
      | "goals"
      | "customGoalText",
      string
    >
  >;
};

export type OnboardingActionEvent =
  | {
      kind: "save-page";
      url?: string;
    }
  | {
      kind: "tag-page";
      url?: string;
    }
  | {
      kind: "open-search";
      url?: string;
    }
  | {
      kind: "save-image";
      url?: string;
    };

export type OnboardingAnnotationEvent =
  | {
      kind: "page-highlight";
      url: string;
    }
  | {
      kind: "image-saved";
    }
  | {
      kind: "youtube-note";
      selectorType: "media_range" | "video_screenshot";
      startTime?: number;
      endTime?: number | null;
    }
  | {
      kind: "twitter-interaction";
      url: string;
      interaction: "save" | "like" | "bookmark" | "retweet";
    };

export type OnboardingSummarizeEvent =
  | {
      kind: "summarize-panel-opened";
      target: OnboardingContentType;
    }
  | {
      kind: "summarize-thread-started";
      target: OnboardingContentType;
    };

export const MOBILE_ONBOARDING_COMPLETE_MESSAGE_TYPE =
  "MEMEX_MOBILE_ONBOARDING_COMPLETE";

export interface MobileOnboardingCompleteBridgeRequest {
  type: typeof MOBILE_ONBOARDING_COMPLETE_MESSAGE_TYPE;
}

export function parseMobileOnboardingCompleteBridgeRequest(
  rawData: string,
): MobileOnboardingCompleteBridgeRequest | null {
  try {
    const parsed = JSON.parse(rawData) as {
      type?: string;
    };

    if (parsed.type !== MOBILE_ONBOARDING_COMPLETE_MESSAGE_TYPE) {
      return null;
    }

    return {
      type: parsed.type,
    };
  } catch {
    return null;
  }
}
