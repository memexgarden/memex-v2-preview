import type {
  OnboardingContentStepId,
  OnboardingContentType,
  OnboardingFlowStep,
  OnboardingPathDoc,
  OnboardingQuestionnaire,
  OnboardingRuntimeContext,
  OnboardingStepId,
  OnboardingSubstepId,
  OnboardingTutorialStepIcon,
} from "@app/common/features/onboarding/types";
import {
  ONBOARDING_DASHBOARD_SEARCH_URL,
  ONBOARDING_LINKEDIN_URL,
  ONBOARDING_MEMEX_WIKIPEDIA_URL,
  ONBOARDING_REDDIT_URL,
  ONBOARDING_TIKTOK_URL,
  ONBOARDING_TWITTER_URL,
  ONBOARDING_YOUTUBE_VIDEO_URLS,
  isOnboardingLinkedInUrl,
  isOnboardingMemexWikipediaUrl,
  isOnboardingRedditUrl,
  isOnboardingTikTokUrl,
  isOnboardingTwitterUrl,
  isOnboardingYoutubeUrl,
} from "./onboarding-tutorial-urls";
import {
  CONTENT_TYPE_LABELS,
  GENERIC_ONBOARDING_CONTENT_TUTORIALS,
  ONBOARDING_CONTENT_TYPE_ORDER,
  getOnboardingContentSaveSubstepId,
  getOnboardingTutorialContentType,
  isGenericOnboardingContentType,
  isOnboardingContentType,
  resolveGenericOnboardingContentTypeFromUrl,
  type GenericOnboardingContentType,
} from "./onboarding-content-types";
import {
  CONTENT_TYPES_WITHOUT_ONBOARDING_STEP,
  getVisibleOnboardingContentTypes,
  hasFeature,
  hasSelectedContentType,
  isContentTypeSubstepVisible,
} from "./onboarding-content-step-visibility";

type OnboardingSubstepDefinition = Omit<OnboardingFlowStep, "url"> & {
  isVisible: (questionnaire: OnboardingQuestionnaire) => boolean;
};

type OnboardingStepDefinition = {
  id: OnboardingStepId;
  kind:
    | "questionnaire"
    | "install"
    | "content"
    | "search"
    | "mobile"
    | "integrations";
  title: string;
  subtitle: string;
  contentType?: OnboardingContentType;
  getUrl?: (questionnaire: OnboardingQuestionnaire) => string | null;
  isVisible: (params: {
    questionnaire: OnboardingQuestionnaire;
    runtime: OnboardingRuntimeContext;
  }) => boolean;
  substeps: OnboardingSubstepDefinition[];
};

function createSubstep(params: {
  id: OnboardingSubstepId;
  title: string;
  description: string;
  contentType: OnboardingContentType | null;
  icon?: OnboardingTutorialStepIcon;
  hotkey?: OnboardingFlowStep["hotkey"];
  optional?: boolean;
  isVisible: (questionnaire: OnboardingQuestionnaire) => boolean;
}): OnboardingSubstepDefinition {
  return params;
}

function getOnboardingContentStepId(
  contentType: OnboardingContentType,
): OnboardingContentStepId {
  return `content-${contentType}`;
}

export function getOnboardingContentTypeForStepId(
  stepId: OnboardingStepId,
): OnboardingContentType | null {
  const contentType = stepId.startsWith("content-")
    ? stepId.slice("content-".length)
    : null;
  return isOnboardingContentType(contentType) ? contentType : null;
}

const GENERIC_CONTENT_STEP_DEFINITIONS = Object.fromEntries(
  ONBOARDING_CONTENT_TYPE_ORDER.filter(isGenericOnboardingContentType).map(
    (contentType) => {
      const tutorial = GENERIC_ONBOARDING_CONTENT_TUTORIALS[contentType];
      const id = getOnboardingContentStepId(contentType);
      const definition: OnboardingStepDefinition = {
        id,
        kind: "content",
        title: CONTENT_TYPE_LABELS[contentType],
        subtitle: "",
        contentType,
        getUrl: () => tutorial.url,
        isVisible: ({ questionnaire }) =>
          !CONTENT_TYPES_WITHOUT_ONBOARDING_STEP.includes(contentType) &&
          hasSelectedContentType(questionnaire, contentType),
        substeps: [
          createSubstep({
            id: getOnboardingContentSaveSubstepId(contentType),
            title: tutorial.title,
            description: tutorial.description,
            contentType,
            isVisible: (questionnaire) =>
              hasSelectedContentType(questionnaire, contentType),
          }),
        ],
      };
      return [id, definition];
    },
  ),
) as Record<
  `content-${GenericOnboardingContentType}`,
  OnboardingStepDefinition
>;

const STEP_DEFINITIONS: Record<OnboardingStepId, OnboardingStepDefinition> = {
  ...GENERIC_CONTENT_STEP_DEFINITIONS,
  questionnaire: {
    id: "questionnaire",
    kind: "questionnaire",
    title: "Questionnaire",
    subtitle: "",
    isVisible: () => true,
    substeps: [],
  },
  "desktop-install-extension": {
    id: "desktop-install-extension",
    kind: "install",
    title: "Install the extension",
    subtitle: "",
    isVisible: ({ runtime }) =>
      runtime.platform === "desktop" && !runtime.extensionInstalled,
    substeps: [],
  },
  "content-web": {
    id: "content-web",
    kind: "content",
    title: CONTENT_TYPE_LABELS.web,
    subtitle: "",
    contentType: "web",
    getUrl: () => ONBOARDING_MEMEX_WIKIPEDIA_URL,
    isVisible: ({ questionnaire }) =>
      getVisibleOnboardingContentTypes(questionnaire).includes("web"),
    substeps: [
      createSubstep({
        id: "save-page-web",
        title: "Save a web page",
        description: 'Use the "heart" icon on the bottom right.',
        icon: "heartEmpty",
        hotkey: "savePage",
        contentType: "web",
        isVisible: (questionnaire) =>
          isContentTypeSubstepVisible({
            questionnaire,
            contentType: "web",
            substepId: "save-page-web",
          }),
      }),
      createSubstep({
        id: "tag-page-web",
        title: "Tag a web page",
        description: 'Use the "#" icon on the action bar (bottom right).',
        icon: "hashtag",
        hotkey: "addTag",
        contentType: "web",
        isVisible: (questionnaire) =>
          isContentTypeSubstepVisible({
            questionnaire,
            contentType: "web",
            substepId: "tag-page-web",
          }),
      }),
      createSubstep({
        id: "annotation-web-highlight",
        title: "Highlight some text",
        description:
          "Select some text on this page, then click the Memex highlight button or use the shortcut to save it.",
        hotkey: "createHighlight",
        contentType: "web",
        isVisible: (questionnaire) =>
          isContentTypeSubstepVisible({
            questionnaire,
            contentType: "web",
            substepId: "annotation-web-highlight",
          }),
      }),
      createSubstep({
        id: "ask-ai-about-sections-web",
        title: "Ask questions about sections",
        description: 'Highlight a piece of text and select "ask AI".',
        contentType: "web",
        isVisible: (questionnaire) =>
          isContentTypeSubstepVisible({
            questionnaire,
            contentType: "web",
            substepId: "ask-ai-about-sections-web",
          }),
      }),
    ],
  },
  "content-youtube": {
    id: "content-youtube",
    kind: "content",
    title: CONTENT_TYPE_LABELS.youtube,
    subtitle: "",
    contentType: "youtube",
    getUrl: () => ONBOARDING_YOUTUBE_VIDEO_URLS[0],
    isVisible: ({ questionnaire }) =>
      getVisibleOnboardingContentTypes(questionnaire).includes("youtube"),
    substeps: [
      createSubstep({
        id: "summarize-youtube",
        title: "Summarize YouTube",
        description:
          "Click summarize on the action bar below the video. You can also select a time range first.",
        contentType: "youtube",
        isVisible: (questionnaire) =>
          isContentTypeSubstepVisible({
            questionnaire,
            contentType: "youtube",
            substepId: "summarize-youtube",
          }),
      }),
    ],
  },
  "content-twitter": {
    id: "content-twitter",
    kind: "content",
    title: CONTENT_TYPE_LABELS.twitter,
    subtitle: "",
    contentType: "twitter",
    getUrl: () => ONBOARDING_TWITTER_URL,
    isVisible: ({ questionnaire }) =>
      getVisibleOnboardingContentTypes(questionnaire).includes("twitter"),
    substeps: [
      createSubstep({
        id: "save-tweet",
        title: "Save an X post",
        description:
          'You can save a tweet with the "heart" icon in the Memex action bar (bottom right)',
        icon: "heartEmpty",
        hotkey: "savePage",
        contentType: "twitter",
        isVisible: (questionnaire) =>
          isContentTypeSubstepVisible({
            questionnaire,
            contentType: "twitter",
            substepId: "save-tweet",
          }),
      }),
      createSubstep({
        id: "bookmark-tweet",
        title: "Bookmark an X post",
        description:
          "Find a post in your X feed and click its bookmark button. Memex automatically saves bookmarked posts to your library.",
        icon: "bookmark",
        contentType: "twitter",
        isVisible: (questionnaire) =>
          isContentTypeSubstepVisible({
            questionnaire,
            contentType: "twitter",
            substepId: "bookmark-tweet",
          }),
      }),
      createSubstep({
        id: "like-tweet",
        title: "Like an X post",
        description: "...and X posts you like",
        icon: "heartEmpty",
        contentType: "twitter",
        optional: true,
        isVisible: (questionnaire) =>
          isContentTypeSubstepVisible({
            questionnaire,
            contentType: "twitter",
            substepId: "like-tweet",
          }),
      }),
      createSubstep({
        id: "retweet-tweet",
        title: "Retweet an X post",
        description: "...and X posts you retweet",
        icon: "hashtag",
        contentType: "twitter",
        optional: true,
        isVisible: (questionnaire) =>
          isContentTypeSubstepVisible({
            questionnaire,
            contentType: "twitter",
            substepId: "retweet-tweet",
          }),
      }),
    ],
  },
  "content-reddit": {
    id: "content-reddit",
    kind: "content",
    title: CONTENT_TYPE_LABELS.reddit,
    subtitle: "",
    contentType: "reddit",
    getUrl: () => ONBOARDING_REDDIT_URL,
    isVisible: ({ questionnaire }) =>
      getVisibleOnboardingContentTypes(questionnaire).includes("reddit"),
    substeps: [
      createSubstep({
        id: "save-reddit-feed-post",
        title: "Save a Reddit post",
        description:
          "Find a post in your Reddit home or subreddit feed, then click the Memex icon beside the post’s voting buttons to save it.",
        icon: "memexLogo",
        contentType: "reddit",
        isVisible: (questionnaire) =>
          isContentTypeSubstepVisible({
            questionnaire,
            contentType: "reddit",
            substepId: "save-reddit-feed-post",
          }),
      }),
    ],
  },
  "content-tiktok": {
    id: "content-tiktok",
    kind: "content",
    title: CONTENT_TYPE_LABELS.tiktok,
    subtitle: "",
    contentType: "tiktok",
    getUrl: () => ONBOARDING_TIKTOK_URL,
    isVisible: ({ questionnaire }) =>
      getVisibleOnboardingContentTypes(questionnaire).includes("tiktok"),
    substeps: [
      createSubstep({
        id: "save-page-tiktok",
        title: "Like or bookmark a TikTok video",
        description:
          "Browse your TikTok feed and click the heart or bookmark button on a video you want to keep. Memex automatically saves liked or bookmarked videos to your library.",
        icon: "heartEmpty",
        contentType: "tiktok",
        isVisible: (questionnaire) =>
          isContentTypeSubstepVisible({
            questionnaire,
            contentType: "tiktok",
            substepId: "save-page-tiktok",
          }),
      }),
    ],
  },
  "content-linkedin": {
    id: "content-linkedin",
    kind: "content",
    title: CONTENT_TYPE_LABELS.linkedin,
    subtitle: "",
    contentType: "linkedin",
    getUrl: () => ONBOARDING_LINKEDIN_URL,
    isVisible: ({ questionnaire }) =>
      getVisibleOnboardingContentTypes(questionnaire).includes("linkedin"),
    substeps: [
      createSubstep({
        id: "save-content-linkedin",
        title: "Save a LinkedIn post",
        description:
          'In your LinkedIn feed, open the three-dot menu at the top right of a post, then choose "Save to Memex".',
        icon: "memexLogo",
        contentType: "linkedin",
        isVisible: (questionnaire) =>
          isContentTypeSubstepVisible({
            questionnaire,
            contentType: "linkedin",
            substepId: "save-content-linkedin",
          }),
      }),
    ],
  },
  search: {
    id: "search",
    kind: "search",
    title: "Search & ask",
    subtitle: "",
    getUrl: () => ONBOARDING_DASHBOARD_SEARCH_URL,
    isVisible: ({ questionnaire, runtime }) =>
      runtime.platform === "desktop" &&
      getVisibleOnboardingContentTypes(questionnaire).length > 0,
    substeps: [
      createSubstep({
        id: "search-terms",
        title: "Search with keywords",
        description: "Simple and fast text search.",
        contentType: null,
        isVisible: () => true,
      }),
      createSubstep({
        id: "search-modes",
        title: "Search with vague memories",
        description: "Fuzzy search with the help of AI.",
        contentType: null,
        isVisible: () => true,
      }),
      createSubstep({
        id: "search-ask",
        title: "Ask questions about search results",
        description: "Ask questions about your library in your AI tools.",
        contentType: null,
        isVisible: () => true,
      }),
    ],
  },
  "mobile-app-share": {
    id: "mobile-app-share",
    kind: "mobile",
    title: "Mobile app",
    subtitle: "",
    isVisible: ({ questionnaire }) => hasFeature(questionnaire, "mobile-app"),
    substeps: [],
  },
  "integrations-handoff": {
    id: "integrations-handoff",
    kind: "integrations",
    title: "Integrations",
    subtitle: "",
    isVisible: ({ questionnaire }) =>
      hasFeature(questionnaire, "integrate-ai-agents") ||
      hasFeature(questionnaire, "integrate-obsidian") ||
      hasFeature(questionnaire, "api-mcp"),
    substeps: [],
  },
};

export function getOnboardingStepDefinition(
  stepId: OnboardingStepId,
): OnboardingStepDefinition {
  return STEP_DEFINITIONS[stepId];
}

export function getVisibleOnboardingStepIds(params: {
  questionnaire: OnboardingQuestionnaire;
  runtime: OnboardingRuntimeContext;
}): OnboardingStepId[] {
  const leadingStepIds: OnboardingStepId[] = ["questionnaire"];
  const trailingStepIds: OnboardingStepId[] = [
    "search",
    "mobile-app-share",
    "integrations-handoff",
  ];
  const contentStepIds = getVisibleOnboardingContentTypes(
    params.questionnaire,
  ).map((contentType) => getOnboardingContentStepId(contentType));

  return [...leadingStepIds, ...contentStepIds, ...trailingStepIds].filter(
    (stepId) => STEP_DEFINITIONS[stepId].isVisible(params),
  );
}

export function getOnboardingStepEntryUrl(params: {
  path: Pick<OnboardingPathDoc, "questionnaire">;
  stepId: OnboardingStepId | null;
  runtime: OnboardingRuntimeContext;
}): string | null {
  if (params.stepId == null) {
    return null;
  }

  return (
    STEP_DEFINITIONS[params.stepId].getUrl?.(params.path.questionnaire) ?? null
  );
}

export function getOnboardingStepSubsteps(params: {
  questionnaire: OnboardingQuestionnaire;
  runtime: OnboardingRuntimeContext;
  stepId: OnboardingStepId;
}): OnboardingFlowStep[] {
  const step = STEP_DEFINITIONS[params.stepId];
  const stepUrl = step.getUrl?.(params.questionnaire) ?? null;

  return step.substeps
    .filter((substep) => substep.isVisible(params.questionnaire))
    .map((substep) => ({
      ...substep,
      url: stepUrl,
    }));
}

export function getRequiredSubstepIdsForStep(params: {
  questionnaire: OnboardingQuestionnaire;
  runtime: OnboardingRuntimeContext;
  stepId: OnboardingStepId;
}): OnboardingSubstepId[] {
  return getOnboardingStepSubsteps(params)
    .filter((substep) => substep.optional !== true)
    .map((substep) => substep.id);
}

export function resolveOnboardingFlowTargetFromUrl(
  url: string,
): OnboardingContentType | null {
  const normalizedUrl = url.trim().toLowerCase();

  const genericContentType = resolveGenericOnboardingContentTypeFromUrl(url);
  if (genericContentType) {
    return getOnboardingTutorialContentType(genericContentType);
  }

  if (isOnboardingYoutubeUrl(normalizedUrl)) {
    return "youtube";
  }
  if (isOnboardingMemexWikipediaUrl(normalizedUrl)) {
    return "web";
  }
  if (isOnboardingTwitterUrl(normalizedUrl)) {
    return "twitter";
  }
  if (isOnboardingRedditUrl(normalizedUrl)) {
    return "reddit";
  }
  if (isOnboardingTikTokUrl(normalizedUrl)) {
    return "tiktok";
  }
  if (isOnboardingLinkedInUrl(normalizedUrl)) {
    return "linkedin";
  }

  return null;
}
