import { describe, expect, it } from "vitest";
import {
  ONBOARDING_DASHBOARD_SEARCH_URL,
  ONBOARDING_LINKEDIN_URL,
  ONBOARDING_MEMEX_WIKIPEDIA_URL,
  ONBOARDING_REDDIT_URL,
  ONBOARDING_TIKTOK_URL,
  ONBOARDING_TWITTER_URL,
  ONBOARDING_YOUTUBE_VIDEO_URLS,
} from "@app/common/features/core/utils/onboarding/onboarding-tutorial-urls";
import {
  applyOnboardingActionEvent,
  applyOnboardingAnnotationEvent,
  applyOnboardingContentSavedEvent,
  applyOnboardingQuestionnaire,
  applyOnboardingSummarizeEvent,
  completeOnboardingStep,
  completeOnboardingSubsteps,
  finishOnboarding,
  getCurrentOnboardingStepId,
  getNextOnboardingStepId,
  getOnboardingStepEntryUrl,
  getPreviousOnboardingStepId,
  hideOnboardingOverlay,
  resolveOnboardingFlowTargetFromUrl,
  resolveOnboardingState,
  resumeOnboarding,
  validateOnboardingQuestionnaire,
} from "@app/common/features/core/utils/onboarding/onboarding-flow";
import { normalizeOnboardingContentTypes } from "@app/common/features/core/utils/onboarding/onboarding-content-types";
import { getOnboardingContentTypeForStepId } from "@app/common/features/core/utils/onboarding/onboarding-flow-definitions";
import type {
  OnboardingContentType,
  OnboardingPathDoc,
  OnboardingQuestionnaire,
} from "@app/common/features/onboarding/types";

const STARTED_AT = "2026-12-01T10:00:00.000Z";
const NOW = "2026-12-01T11:00:00.000Z";

function questionnaire(
  overrides: Partial<OnboardingQuestionnaire> = {},
): OnboardingQuestionnaire {
  return {
    features: [],
    savingTargets: [],
    integrations: [],
    customIntegrationText: null,
    goals: [],
    customGoalText: null,
    customSavingTargetText: null,
    ...overrides,
  };
}

/** A path whose extension tutorial has started, before any tutorial step. */
function startedPath(
  overrides: Partial<OnboardingQuestionnaire> = {},
  progress: OnboardingPathDoc["progress"] = {},
): OnboardingPathDoc {
  return {
    version: 3,
    status: "in_progress",
    questionnaire: questionnaire(overrides),
    progress: {
      questionnaire: STARTED_AT,
      "extension-tutorial-started": STARTED_AT,
      ...progress,
    },
  };
}

function visibleSubsteps(path: OnboardingPathDoc) {
  const { stepOrder, steps } = resolveOnboardingState({ path });
  return Object.fromEntries(
    stepOrder.map((stepId) => [
      stepId,
      steps[stepId]!.substeps.map((substep) => substep.id),
    ]),
  );
}

describe("onboarding steps of a questionnaire", () => {
  it("shows one step per selected content type, web first, then search", () => {
    const path = startedPath({
      savingTargets: ["twitter", "youtube", "web", "linkedin", "pdf"],
    });

    expect(visibleSubsteps(path)).toEqual({
      questionnaire: [],
      "content-web": ["save-page-web", "annotation-web-highlight"],
      "content-youtube": ["summarize-youtube"],
      "content-twitter": ["bookmark-tweet"],
      "content-linkedin": ["save-content-linkedin"],
      "content-pdf": ["save-content-pdf"],
      search: ["search-terms", "search-modes", "search-ask"],
    });
    expect(resolveOnboardingState({ path }).stepOrder.slice(0, 2)).toEqual([
      "questionnaire",
      "content-web",
    ]);
    expect(getCurrentOnboardingStepId(path)).toBe("content-web");
  });

  it("teaches Substack and the highlighter on the web page step", () => {
    expect(
      visibleSubsteps(startedPath({ savingTargets: ["substack"] })),
    ).toMatchObject({
      "content-web": ["save-page-web", "annotation-web-highlight"],
    });
    expect(
      visibleSubsteps(startedPath({ savingTargets: ["annotation"] })),
    ).toMatchObject({ "content-web": ["annotation-web-highlight"] });
  });

  it.each<OnboardingContentType>(["instagram", "tiktok", "facebook", "reddit"])(
    "has no step for %s",
    (contentType) => {
      expect(
        resolveOnboardingState({
          path: startedPath({ savingTargets: [contentType] }),
        }).stepOrder,
      ).toEqual(["questionnaire"]);
    },
  );

  it("keeps the web page first for the summaries goal", () => {
    const { stepOrder } = resolveOnboardingState({
      path: startedPath({
        savingTargets: ["twitter", "youtube", "web"],
        goals: ["learning-faster-with-summaries-and-chat"],
      }),
    });

    expect(stepOrder.slice(1, 4)).toEqual([
      "content-web",
      "content-youtube",
      "content-twitter",
    ]);
  });

  it("adds the mobile app and the integrations for their features", () => {
    expect(
      resolveOnboardingState({
        path: startedPath({ features: ["mobile-app", "api-mcp"] }),
      }).stepOrder,
    ).toEqual(["questionnaire", "mobile-app-share", "integrations-handoff"]);
  });

  it("hides the search step on mobile", () => {
    const path = startedPath({ savingTargets: ["web"] });

    expect(
      resolveOnboardingState({ path, runtime: { platform: "mobile" } })
        .stepOrder,
    ).toEqual(["questionnaire", "content-web"]);
  });

  it("marks the first unfinished substep as in progress", () => {
    const path = startedPath(
      { savingTargets: ["web"] },
      { "save-page-web": NOW },
    );
    const step = resolveOnboardingState({ path }).steps["content-web"]!;

    expect(step.status).toBe("in_progress");
    expect(step.substeps.map(({ id, status }) => [id, status])).toEqual([
      ["save-page-web", "completed"],
      ["annotation-web-highlight", "in_progress"],
    ]);
  });

  it("has no current step after the user stops onboarding", () => {
    const path = {
      ...startedPath({ savingTargets: ["web"] }),
      status: "aborted" as const,
    };
    const state = resolveOnboardingState({ path });

    expect(state.currentStepId).toBeNull();
    expect(state.steps["content-web"]!.status).toBe("completed");
  });

  it("finds the neighbours and the entry page of a step", () => {
    const path = startedPath({ savingTargets: ["web", "youtube"] });

    expect(getNextOnboardingStepId(path, "content-web")).toBe(
      "content-youtube",
    );
    expect(getNextOnboardingStepId(path, "search")).toBeNull();
    expect(getPreviousOnboardingStepId(path, "content-youtube")).toBe(
      "content-web",
    );
    expect(getPreviousOnboardingStepId(path, "questionnaire")).toBeNull();
    expect(getOnboardingStepEntryUrl(path, "content-web")).toBe(
      ONBOARDING_MEMEX_WIKIPEDIA_URL,
    );
    expect(getOnboardingStepEntryUrl(path, "content-youtube")).toBe(
      ONBOARDING_YOUTUBE_VIDEO_URLS[0],
    );
    expect(getOnboardingStepEntryUrl(path, "search")).toBe(
      ONBOARDING_DASHBOARD_SEARCH_URL,
    );
    expect(getOnboardingStepEntryUrl(path, "questionnaire")).toBeNull();
    expect(getOnboardingStepEntryUrl(path, null)).toBeNull();
  });

  it("maps step IDs and saving targets to content types", () => {
    expect(getOnboardingContentTypeForStepId("content-pdf")).toBe("pdf");
    expect(getOnboardingContentTypeForStepId("search")).toBeNull();
    expect(
      normalizeOnboardingContentTypes(["images", "web", "kindle-highlights"]),
    ).toEqual(["web", "image"]);
    expect(normalizeOnboardingContentTypes(null)).toEqual([]);
  });

  it.each([
    [ONBOARDING_YOUTUBE_VIDEO_URLS[0], "youtube"],
    [ONBOARDING_MEMEX_WIKIPEDIA_URL, "web"],
    [ONBOARDING_TWITTER_URL, "twitter"],
    [ONBOARDING_REDDIT_URL, "reddit"],
    [ONBOARDING_TIKTOK_URL, "tiktok"],
    [ONBOARDING_LINKEDIN_URL, "linkedin"],
    ["https://en.wikipedia.org/wiki/Hypertext", null],
  ])("resolves the tutorial target of %s", (url, target) => {
    expect(resolveOnboardingFlowTargetFromUrl(url)).toBe(target);
  });
});

describe("onboarding questionnaire", () => {
  it("requires a goal, a saving target and the text of another goal", () => {
    expect(validateOnboardingQuestionnaire(questionnaire())).toEqual({
      isValid: false,
      errors: {
        goals: "Select at least one goal.",
        savingTargets: "Select at least one content type.",
      },
    });
    expect(
      validateOnboardingQuestionnaire(
        questionnaire({ goals: ["something-else"], savingTargets: ["web"] }),
      ).errors,
    ).toEqual({ customGoalText: "Describe your goal with Memex." });
    expect(
      validateOnboardingQuestionnaire(
        questionnaire({
          goals: ["second-brain-for-ai-agents"],
          customSavingTargetText: "Recipes",
        }),
      ).isValid,
    ).toBe(true);
  });

  it("saves the answers and keeps the first completion time", () => {
    const path = startedPath();
    const next = applyOnboardingQuestionnaire({
      path,
      questionnaire: questionnaire({ savingTargets: ["web", "web"] }),
      now: NOW,
    });

    expect(next.questionnaire.savingTargets).toEqual(["web"]);
    expect(next.progress.questionnaire).toBe(STARTED_AT);
    expect(path.questionnaire.savingTargets).toEqual([]);
  });
});

describe("onboarding progress", () => {
  it("completes a step with its last required substep, then onboarding with its last step", () => {
    const path = completeOnboardingSubsteps({
      path: startedPath({ savingTargets: ["web"] }),
      substepIds: ["save-page-web"],
      now: STARTED_AT,
    });
    expect(path.progress["save-page-web"]).toBe(STARTED_AT);
    expect(path.progress["content-web"]).toBeUndefined();

    const withWeb = completeOnboardingSubsteps({
      path,
      substepIds: ["annotation-web-highlight"],
      now: NOW,
    });

    expect(withWeb.progress["content-web"]).toBe(NOW);
    expect(withWeb.progress.onboarding_complete).toBeUndefined();
    expect(getCurrentOnboardingStepId(withWeb)).toBe("search");

    const done = completeOnboardingSubsteps({
      path: withWeb,
      substepIds: ["search-terms", "search-modes", "search-ask"],
      now: NOW,
    });
    expect(done.progress.search).toBe(NOW);
    expect(done.progress.onboarding_complete).toBe(NOW);
  });

  it("ignores substeps that the path does not show", () => {
    const path = startedPath({ savingTargets: ["web"] });

    expect(
      completeOnboardingSubsteps({
        path,
        substepIds: ["save-tweet"],
        now: NOW,
      }),
    ).toEqual(path);
  });

  it("records nothing before the tutorial starts, or while it is paused", () => {
    const notStarted = startedPath({ savingTargets: ["web"] });
    delete notStarted.progress["extension-tutorial-started"];
    const paused = hideOnboardingOverlay(
      startedPath({ savingTargets: ["web"] }),
      NOW,
    );

    for (const path of [notStarted, paused]) {
      expect(
        completeOnboardingSubsteps({
          path,
          substepIds: ["save-page-web"],
          now: NOW,
        }).progress["save-page-web"],
      ).toBeUndefined();
      expect(
        applyOnboardingContentSavedEvent({ path, contentType: "web", now: NOW })
          .progress["save-page-web"],
      ).toBeUndefined();
    }
    expect(resumeOnboarding(paused).progress["overlay-paused"]).toBeUndefined();
  });

  it("finishes at the given step with earlier steps open", () => {
    const path = startedPath({ savingTargets: ["web"] });

    expect(
      completeOnboardingStep(path, "search", NOW).progress.onboarding_complete,
    ).toBeUndefined();
    expect(
      finishOnboarding(path, "search", NOW).progress.onboarding_complete,
    ).toBe(NOW);
  });

  it("completes the save of the current content type only", () => {
    const path = startedPath({ savingTargets: ["web", "youtube"] });

    expect(
      applyOnboardingContentSavedEvent({ path, contentType: "web", now: NOW })
        .progress["save-page-web"],
    ).toBe(NOW);
    expect(
      applyOnboardingContentSavedEvent({
        path,
        contentType: "annotation",
        now: NOW,
      }).progress["annotation-web-highlight"],
    ).toBe(NOW);
    expect(
      applyOnboardingContentSavedEvent({
        path,
        contentType: "linkedin",
        now: NOW,
      }),
    ).toEqual(path);
  });

  it("completes a page save on its own tutorial page only", () => {
    const path = startedPath({ savingTargets: ["web"] });
    const save = (url?: string) =>
      applyOnboardingActionEvent({
        path,
        event: { kind: "save-page", url },
        now: NOW,
      }).progress["save-page-web"];

    expect(save(ONBOARDING_MEMEX_WIKIPEDIA_URL)).toBe(NOW);
    expect(save(ONBOARDING_YOUTUBE_VIDEO_URLS[0])).toBeUndefined();
    expect(save()).toBeUndefined();
  });

  it("completes a highlight on the web step and a bookmark on the X step", () => {
    const web = startedPath({ savingTargets: ["web"] });
    const twitter = startedPath({ savingTargets: ["twitter"] });

    expect(
      applyOnboardingAnnotationEvent({
        path: web,
        event: { kind: "page-highlight", url: ONBOARDING_MEMEX_WIKIPEDIA_URL },
        now: NOW,
      }).progress["annotation-web-highlight"],
    ).toBe(NOW);
    expect(
      applyOnboardingAnnotationEvent({
        path: twitter,
        event: {
          kind: "twitter-interaction",
          url: ONBOARDING_TWITTER_URL,
          interaction: "bookmark",
        },
        now: NOW,
      }).progress["content-twitter"],
    ).toBe(NOW);
    expect(
      applyOnboardingAnnotationEvent({
        path: twitter,
        event: {
          kind: "twitter-interaction",
          url: ONBOARDING_TWITTER_URL,
          interaction: "save",
        },
        now: NOW,
      }),
    ).toEqual(twitter);
  });

  it("completes a summary on the step of its target only", () => {
    const path = startedPath({ savingTargets: ["youtube"] });
    const summarize = (target: OnboardingContentType) =>
      applyOnboardingSummarizeEvent({
        path,
        event: { kind: "summarize-thread-started", target },
        now: NOW,
      }).progress["summarize-youtube"];

    expect(summarize("youtube")).toBe(NOW);
    expect(summarize("web")).toBeUndefined();
  });
});
