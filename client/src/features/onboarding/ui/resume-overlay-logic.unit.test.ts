import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ONBOARDING_MEMEX_WIKIPEDIA_URL,
  ONBOARDING_YOUTUBE_VIDEO_URLS,
} from "@app/common/features/core/utils/onboarding/onboarding-tutorial-urls";
import { resolveOnboardingState } from "@app/common/features/core/utils/onboarding/onboarding-flow";
import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";
import { getMemexUrl } from "@/features/core/utils/memex-url-utils";
import {
  setupResumeOverlayLogic,
  startedPath,
  STARTED_AT,
  USER_ID,
} from "./test-resume-overlay-logic";

const SEARCH_PAGE_URL = getMemexUrl("/dashboard/search");
const YOUTUBE_URL = ONBOARDING_YOUTUBE_VIDEO_URLS[0]!;
const SUMMARIZE_BUTTON = '[data-action-id="youtube-summarize"]';
const SEARCH_INPUT = '[data-testid="dashboard-search-input-frame"]';
const WEB_DONE = {
  "save-page-web": STARTED_AT,
  "annotation-web-highlight": STARTED_AT,
  "content-web": STARTED_AT,
};

function step(path: OnboardingPathDoc, stepId: "content-web" | "search") {
  return resolveOnboardingState({ path }).steps[stepId]!;
}

function nextParams(
  path: OnboardingPathDoc,
  overrides: Partial<
    Parameters<ReturnType<typeof setupResumeOverlayLogic>["logic"]["next"]>[0]
  > = {},
) {
  return {
    path,
    displayStepId: "content-web" as const,
    displayStep: step(path, "content-web"),
    isViewingNonTutorialCurrentStep: false,
    resolvedCurrentStepId: "content-web" as const,
    currentStepRequiresAction: false,
    nextTutorialStepId: null,
    ...overrides,
  };
}

describe("ResumeOverlayLogic pause and finish", () => {
  it("saves the pause and shows it before the save ends", async () => {
    const path = startedPath(["web"]);
    const context = setupResumeOverlayLogic({ path });
    await context.logic.initialize();

    const pause = context.logic.pause(path);
    expect(context.logic.state.pausedOverride).toBe(true);
    await pause;

    const saved = context.savePath.mock.calls[0]?.[0];
    expect(saved?.progress["overlay-paused"]).toEqual(expect.any(String));
    expect(context.updateOnboardingPath).toHaveBeenCalledWith(saved);
  });

  it.each(["pause", "continue"] as const)(
    "logs a failed %s also after cleanup",
    async (action) => {
      const path = startedPath(["web"], { "overlay-paused": STARTED_AT });
      const context = setupResumeOverlayLogic({ path });
      await context.logic.initialize();
      const error = new Error("offline");
      let fail = (_error: Error) => undefined as void;
      context.savePath.mockImplementationOnce(
        () =>
          new Promise((_resolve, reject) => {
            fail = reject;
          }),
      );

      const run =
        action === "pause"
          ? context.logic.pause(path)
          : context.logic.continue({
              path,
              isPersistedPaused: true,
              currentStepId: "content-web",
            });
      await context.logic.cleanup();
      fail(error);
      await run;

      expect(context.logError).toHaveBeenCalledWith(
        expect.stringMatching(/^Failed to persist (paused|resumed)/),
        { error },
      );
      expect(context.assigned).toEqual([]);
    },
  );

  it("shows the overlay again after a failed pause", async () => {
    const path = startedPath(["web"]);
    const context = setupResumeOverlayLogic({ path });
    await context.logic.initialize();
    context.savePath.mockRejectedValueOnce(new Error("offline"));

    await context.logic.pause(path);

    expect(context.logic.state).toMatchObject({
      pausedOverride: null,
      pauseState: "error",
    });
  });

  it("resumes and opens the page of the current step", async () => {
    const path = startedPath(["web"], { "overlay-paused": STARTED_AT });
    const context = setupResumeOverlayLogic({ path });
    await context.logic.initialize();

    await context.logic.continue({
      path,
      isPersistedPaused: true,
      currentStepId: "content-web",
    });

    expect(
      context.savePath.mock.calls[0]?.[0].progress["overlay-paused"],
    ).toBeUndefined();
    expect(context.assigned).toEqual([ONBOARDING_MEMEX_WIKIPEDIA_URL]);
    expect(context.logic.state.preferredStepId).toBe("content-web");
  });

  it("does not open the step after a cleanup during the resume", async () => {
    const path = startedPath(["web"], { "overlay-paused": STARTED_AT });
    const context = setupResumeOverlayLogic({ path });
    await context.logic.initialize();

    const resume = context.logic.continue({
      path,
      isPersistedPaused: true,
      currentStepId: "content-web",
    });
    await context.logic.cleanup();
    await resume;

    expect(context.savePath).toHaveBeenCalledTimes(1);
    expect(context.assigned).toEqual([]);
  });

  it("stops onboarding and closes the tab", async () => {
    const path = startedPath(["web"]);
    const context = setupResumeOverlayLogic({ path });
    await context.logic.initialize();

    context.logic.finish(path);
    await vi.waitFor(() =>
      expect(context.logic.state.finishState).toBe("success"),
    );

    expect(context.savePath.mock.calls[0]?.[0].status).toBe("aborted");
    expect(context.closeCurrentTab).toHaveBeenCalledTimes(1);
    expect(context.close).not.toHaveBeenCalled();
  });

  it("logs a failed tab close and closes the window instead", async () => {
    const context = setupResumeOverlayLogic({ path: null });
    await context.logic.initialize();
    const error = new Error("no tab");
    context.closeCurrentTab.mockRejectedValueOnce(error);

    context.logic.finish(null);
    await vi.waitFor(() => expect(context.close).toHaveBeenCalledTimes(1));

    expect(context.logError).toHaveBeenCalledWith(
      "Failed to close onboarding tab via RPC",
      { error },
    );
  });
});

describe("ResumeOverlayLogic steps", () => {
  it("completes a step, then opens the next one", async () => {
    const path = startedPath(["web", "youtube"]);
    const context = setupResumeOverlayLogic({ path });
    await context.logic.initialize();

    await context.logic.next(
      nextParams(path, { currentStepRequiresAction: true }),
    );

    expect(
      context.savePath.mock.calls[0]?.[0].progress["content-web"],
    ).toBeDefined();
    expect(context.assigned).toEqual([YOUTUBE_URL]);
  });

  it("does not open the next step after a cleanup during the save", async () => {
    const path = startedPath(["web", "youtube"]);
    const context = setupResumeOverlayLogic({ path });
    await context.logic.initialize();

    const next = context.logic.next(
      nextParams(path, { currentStepRequiresAction: true }),
    );
    await context.logic.cleanup();
    await next;

    expect(context.savePath).toHaveBeenCalledTimes(1);
    expect(context.assigned).toEqual([]);
  });

  it.each([
    ["integrations-handoff", "#integrations"],
    ["mobile-app-share", "#mobile-app"],
  ] as const)("opens the get started section of %s", async (stepId, hash) => {
    const path = startedPath(["web"], WEB_DONE);
    const context = setupResumeOverlayLogic({ path });
    await context.logic.initialize();

    await context.logic.next(nextParams(path, { nextTutorialStepId: stepId }));
    await context.logic.next(
      nextParams(path, {
        isViewingNonTutorialCurrentStep: true,
        resolvedCurrentStepId: stepId,
      }),
    );

    const url = `${getMemexUrl("/get-started")}${hash}`;
    expect(context.assigned).toEqual([url, url]);
  });

  it("opens get started without a section for the questionnaire", async () => {
    const path = startedPath(["web"], WEB_DONE);
    const context = setupResumeOverlayLogic({ path });
    await context.logic.initialize();

    await context.logic.next(
      nextParams(path, {
        isViewingNonTutorialCurrentStep: true,
        resolvedCurrentStepId: "questionnaire",
      }),
    );
    await context.logic.next(
      nextParams(path, { nextTutorialStepId: "questionnaire" }),
    );

    expect(context.assigned).toEqual([getMemexUrl("/get-started")]);
  });

  it("stays on a page that already shows the step", async () => {
    const path = startedPath(["web"]);
    const context = setupResumeOverlayLogic({
      path,
      currentHref: `${ONBOARDING_MEMEX_WIKIPEDIA_URL}#History`,
    });
    await context.logic.initialize();

    context.logic.goToStep("content-web", path);
    context.logic.goToStep("search", path);

    expect(context.assigned).toEqual([SEARCH_PAGE_URL]);
  });

  it("goes through the search substeps one card at a time", async () => {
    const path = startedPath(["web"], {
      ...WEB_DONE,
      "search-terms": STARTED_AT,
    });
    const context = setupResumeOverlayLogic({
      path,
      currentHref: SEARCH_PAGE_URL,
    });
    await context.logic.initialize();
    const search = step(path, "search");
    const params = nextParams(path, {
      displayStepId: "search",
      displayStep: search,
    });
    expect(context.logic.getSearchSubstepIndex(search)).toBe(1);

    await context.logic.nextSearchSubstep(params);
    expect(context.completeSubsteps).toHaveBeenCalledWith({
      substepIds: ["search-modes"],
    });
    expect(context.logic.getSearchSubstepIndex(search)).toBe(2);
    expect(context.logic.getSearchSubstepIndex(search, 9)).toBe(2);

    context.logic.previous({
      isSearchStep: true,
      step: search,
      path,
      previousTutorialStepId: "content-web",
    });
    expect(context.logic.getSearchSubstepIndex(search)).toBe(1);

    await context.logic.nextSearchSubstep(params);
    await context.logic.nextSearchSubstep(params);
    expect(context.completeOnboarding).toHaveBeenCalledTimes(1);
    expect(context.savePath).toHaveBeenCalledWith(
      expect.objectContaining({
        progress: expect.objectContaining({
          onboarding_complete: expect.any(String),
        }),
      }),
      { expectedUserId: USER_ID },
    );
    // The search page is open already.
    expect(context.assigned).toEqual([]);
  });

  it("shows the last search card when every substep is complete", async () => {
    const path = startedPath(["web"], {
      ...WEB_DONE,
      "search-terms": STARTED_AT,
      "search-modes": STARTED_AT,
      "search-ask": STARTED_AT,
    });
    const { logic } = setupResumeOverlayLogic({ path });

    expect(logic.getSearchSubstepIndex(step(path, "search"))).toBe(2);
  });

  it("returns to the search card and reports a failed substep save", async () => {
    const path = startedPath(["web"], WEB_DONE);
    const context = setupResumeOverlayLogic({ path });
    await context.logic.initialize();
    context.completeSubsteps.mockRejectedValueOnce(new Error("offline"));

    await context.logic.nextSearchSubstep(
      nextParams(path, {
        displayStepId: "search",
        displayStep: step(path, "search"),
      }),
    );

    expect(context.logic.state.viewedSearchSubstepIndex).toBeNull();
    expect(context.reported).toEqual([
      "onboarding-resume-overlay:search-substep",
    ]);
  });

  it("goes from the first search card to the previous step", async () => {
    const path = startedPath(["web"]);
    const context = setupResumeOverlayLogic({ path });
    await context.logic.initialize();

    context.logic.previous({
      isSearchStep: true,
      step: step(path, "search"),
      path,
      previousTutorialStepId: "content-web",
    });
    context.logic.previous({
      isSearchStep: false,
      step: step(path, "content-web"),
      path,
      previousTutorialStepId: "questionnaire",
    });

    expect(context.assigned).toEqual([ONBOARDING_MEMEX_WIKIPEDIA_URL]);
  });
});

describe("ResumeOverlayLogic timers", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("follows the summarize button with a card above it", async () => {
    vi.useFakeTimers();
    const context = setupResumeOverlayLogic({
      path: startedPath(["youtube"]),
      currentHref: YOUTUBE_URL,
    });
    await context.logic.initialize();
    expect(context.logic.state.youtubeSummarizeAnchor).toBeNull();

    context.elements.set(SUMMARIZE_BUTTON, {
      left: 400,
      top: 300,
      width: 100,
      height: 40,
    });
    vi.advanceTimersByTime(500);
    expect(context.logic.state.youtubeSummarizeAnchor).toEqual({
      left: 270,
      bottom: 516,
    });
    const listener = vi.fn();
    context.logic.subscribe(listener);
    vi.advanceTimersByTime(500);
    expect(listener).not.toHaveBeenCalled();

    context.elements.set(SUMMARIZE_BUTTON, {
      left: 0,
      top: 900,
      width: 100,
      height: 40,
    });
    vi.advanceTimersByTime(500);
    expect(context.logic.state.youtubeSummarizeAnchor).toBeNull();

    await context.logic.cleanup();
    expect(context.intervals.size).toBe(0);
  });

  it.each([
    [0, 20],
    [950, 620],
  ])(
    "keeps the card below the search input at %d px inside the window",
    async (left, cardLeft) => {
      vi.useFakeTimers();
      const context = setupResumeOverlayLogic({
        path: startedPath(["web"]),
        currentHref: SEARCH_PAGE_URL,
      });
      context.elements.set(SEARCH_INPUT, {
        left,
        top: 100,
        width: 50,
        height: 40,
      });

      await context.logic.initialize();

      expect(context.logic.state.dashboardSearchAnchor).toEqual({
        left: cardLeft,
        top: 156,
      });
      await context.logic.cleanup();
    },
  );

  it("ends the activation intro after its exit animation", async () => {
    vi.useFakeTimers();
    const path = startedPath(["web"]);
    const context = setupResumeOverlayLogic({
      path,
      isActivationIntroContext: true,
    });
    await context.logic.initialize();

    context.logic.receiveInputs({
      ...context.inputs,
      isActivationIntroContext: false,
    });
    expect(context.logic.state.isActivationIntroSequenceActive).toBe(true);
    vi.advanceTimersByTime(180);
    expect(context.logic.state.isActivationIntroSequenceActive).toBe(false);
  });
});

it("does not apply a saved search step to another account", async () => {
  const path = startedPath(["web"], WEB_DONE);
  const context = setupResumeOverlayLogic({ path });
  await context.logic.initialize();
  const pending = context.logic.nextSearchSubstep(
    nextParams(path, {
      displayStepId: "search",
      displayStep: step(path, "search"),
    }),
  );
  context.globalState.user = { id: "another-account" };
  await pending;
  expect(context.completeSubsteps).toHaveBeenCalledTimes(1);
  expect(context.updateOnboardingPath).not.toHaveBeenCalled();
});

it("keeps a submitted resume but does not navigate a restarted overlay", async () => {
  const path = startedPath(["web"], { "overlay-paused": STARTED_AT });
  const context = setupResumeOverlayLogic({ path });
  await context.logic.initialize();
  let finish!: (path: OnboardingPathDoc) => void;
  context.savePath.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const pending = context.logic.continue({
    path,
    isPersistedPaused: true,
    currentStepId: "content-web",
  });
  await context.logic.cleanup();
  await context.logic.initialize();
  finish(path);
  await pending;
  expect(context.savePath).toHaveBeenCalledTimes(1);
  expect(context.assigned).toEqual([]);
  expect(context.updateOnboardingPath).not.toHaveBeenCalled();
});
