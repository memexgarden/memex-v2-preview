import {
  ONBOARDING_CONTENT_TYPE_ORDER,
  getOnboardingTutorialContentType,
  isGenericOnboardingContentType,
  normalizeOnboardingContentTypes,
  type SpecializedOnboardingContentType,
} from "./onboarding-content-types";
import type {
  OnboardingContentType,
  OnboardingFeature,
  OnboardingGoal,
  OnboardingQuestionnaire,
  OnboardingSubstepId,
} from "@app/common/features/onboarding/types";

export function hasFeature(
  questionnaire: Pick<OnboardingQuestionnaire, "features">,
  feature: OnboardingFeature,
): boolean {
  return questionnaire.features.includes(feature);
}

function hasGoal(
  questionnaire: Pick<OnboardingQuestionnaire, "goals">,
  goal: OnboardingGoal,
): boolean {
  return questionnaire.goals?.includes(goal) ?? false;
}

type OnboardingContentTypeFeatureMapping = {
  stepVisibleWhenFeaturesSelected: OnboardingFeature[];
  substepsByFeature: Partial<Record<OnboardingFeature, OnboardingSubstepId[]>>;
  substepsByGoal: Partial<Record<OnboardingGoal, OnboardingSubstepId[]>>;
  savingSubsteps: OnboardingSubstepId[];
  savingSubstepsRequireSelectedTarget: boolean;
  substepsShownWhenContentTypeSelected: OnboardingSubstepId[];
};

const ONBOARDING_CONTENT_TYPE_FEATURE_MAPPING: Record<
  SpecializedOnboardingContentType,
  OnboardingContentTypeFeatureMapping
> = {
  web: {
    stepVisibleWhenFeaturesSelected: [
      "web-highlights",
      "summarize-web-youtube",
    ],
    substepsByFeature: {},
    substepsByGoal: {},
    savingSubsteps: ["save-page-web", "annotation-web-highlight"],
    savingSubstepsRequireSelectedTarget: false,
    substepsShownWhenContentTypeSelected: [],
  },
  youtube: {
    stepVisibleWhenFeaturesSelected: ["youtube-notes", "summarize-web-youtube"],
    substepsByFeature: {},
    substepsByGoal: {},
    savingSubsteps: [],
    savingSubstepsRequireSelectedTarget: true,
    substepsShownWhenContentTypeSelected: ["summarize-youtube"],
  },
  twitter: {
    stepVisibleWhenFeaturesSelected: ["capture-x-posts"],
    substepsByFeature: {},
    substepsByGoal: {},
    savingSubsteps: [],
    savingSubstepsRequireSelectedTarget: true,
    substepsShownWhenContentTypeSelected: ["bookmark-tweet"],
  },
  reddit: {
    stepVisibleWhenFeaturesSelected: [],
    substepsByFeature: {},
    substepsByGoal: {},
    savingSubsteps: ["save-reddit-feed-post"],
    savingSubstepsRequireSelectedTarget: true,
    substepsShownWhenContentTypeSelected: [],
  },
  tiktok: {
    stepVisibleWhenFeaturesSelected: [],
    substepsByFeature: {},
    substepsByGoal: {},
    savingSubsteps: ["save-page-tiktok"],
    savingSubstepsRequireSelectedTarget: true,
    substepsShownWhenContentTypeSelected: [],
  },
  linkedin: {
    stepVisibleWhenFeaturesSelected: [],
    substepsByFeature: {},
    substepsByGoal: {},
    savingSubsteps: ["save-content-linkedin"],
    savingSubstepsRequireSelectedTarget: true,
    substepsShownWhenContentTypeSelected: [],
  },
};

export function hasSelectedContentType(
  questionnaire: Pick<OnboardingQuestionnaire, "savingTargets">,
  contentType: OnboardingContentType,
): boolean {
  return normalizeOnboardingContentTypes(questionnaire.savingTargets).includes(
    contentType,
  );
}

function getGoalDrivenSummaryContentTypes(
  questionnaire: Pick<OnboardingQuestionnaire, "goals" | "savingTargets">,
): OnboardingContentType[] {
  if (
    !questionnaire.goals?.includes("learning-faster-with-summaries-and-chat")
  ) {
    return [];
  }

  const selectedContentTypes = normalizeOnboardingContentTypes(
    questionnaire.savingTargets,
  );
  const hasYoutubeSelected = selectedContentTypes.includes("youtube");
  const hasWebSelected = selectedContentTypes.includes("web");

  if (hasYoutubeSelected && hasWebSelected) {
    return ["youtube", "web"];
  }
  if (hasYoutubeSelected) {
    return ["youtube"];
  }
  if (hasWebSelected) {
    return ["web"];
  }

  return [];
}

function hasEffectiveFeatureForContentType(params: {
  questionnaire: Pick<
    OnboardingQuestionnaire,
    "features" | "goals" | "savingTargets"
  >;
  feature: OnboardingFeature;
  contentType: OnboardingContentType;
}): boolean {
  if (
    params.feature === "summarize-web-youtube" &&
    getGoalDrivenSummaryContentTypes(params.questionnaire).includes(
      params.contentType,
    )
  ) {
    return true;
  }

  return hasFeature(params.questionnaire, params.feature);
}

export function isContentTypeSubstepVisible(params: {
  questionnaire: OnboardingQuestionnaire;
  contentType: OnboardingContentType;
  substepId: OnboardingSubstepId;
}): boolean {
  if (isGenericOnboardingContentType(params.contentType)) {
    return hasSelectedContentType(params.questionnaire, params.contentType);
  }
  const mapping = ONBOARDING_CONTENT_TYPE_FEATURE_MAPPING[params.contentType];
  if (params.contentType === "web") {
    if (
      params.substepId === "annotation-web-highlight" &&
      hasSelectedContentType(params.questionnaire, "annotation")
    ) {
      return true;
    }
  }
  const hasSelectedTarget =
    hasSelectedContentType(params.questionnaire, params.contentType) ||
    (params.contentType === "web" &&
      hasSelectedContentType(params.questionnaire, "substack"));

  if (mapping.savingSubsteps.includes(params.substepId) && hasSelectedTarget) {
    return true;
  }

  if (
    mapping.substepsShownWhenContentTypeSelected.includes(params.substepId) &&
    hasSelectedTarget
  ) {
    return true;
  }

  if (
    (Object.keys(mapping.substepsByGoal) as OnboardingGoal[]).some(
      (goal) =>
        hasGoal(params.questionnaire, goal) &&
        mapping.substepsByGoal[goal]?.includes(params.substepId),
    )
  ) {
    return true;
  }

  return (Object.keys(mapping.substepsByFeature) as OnboardingFeature[]).some(
    (feature) =>
      hasEffectiveFeatureForContentType({
        questionnaire: params.questionnaire,
        feature,
        contentType: params.contentType,
      }) && mapping.substepsByFeature[feature]?.includes(params.substepId),
  );
}

function getContentTypePriorityOrder(
  questionnaire: OnboardingQuestionnaire,
): OnboardingContentType[] {
  if (hasFeature(questionnaire, "saving-searching-content")) {
    return ONBOARDING_CONTENT_TYPE_ORDER;
  }

  if (
    questionnaire.goals?.includes("learning-faster-with-summaries-and-chat")
  ) {
    return [
      "youtube",
      ...ONBOARDING_CONTENT_TYPE_ORDER.filter(
        (contentType) => contentType !== "youtube",
      ),
    ];
  }

  return ONBOARDING_CONTENT_TYPE_ORDER;
}

// Selectable as content types, but without a tutorial step in onboarding.
export const CONTENT_TYPES_WITHOUT_ONBOARDING_STEP: OnboardingContentType[] = [
  "instagram",
  "tiktok",
  "facebook",
  "reddit",
];

export function getVisibleOnboardingContentTypes(
  questionnaire: OnboardingQuestionnaire,
): OnboardingContentType[] {
  const selectedContentTypes = normalizeOnboardingContentTypes(
    questionnaire.savingTargets,
  ).map(getOnboardingTutorialContentType);
  const visibleContentTypes = getContentTypePriorityOrder(questionnaire).filter(
    (contentType) =>
      !CONTENT_TYPES_WITHOUT_ONBOARDING_STEP.includes(contentType) &&
      selectedContentTypes.includes(contentType),
  );
  if (visibleContentTypes.includes("web")) {
    return [
      "web",
      ...visibleContentTypes.filter((contentType) => contentType !== "web"),
    ];
  }
  return visibleContentTypes;
}
