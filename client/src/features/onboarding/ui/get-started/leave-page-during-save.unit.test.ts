import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";
import { buildLandingDemoPricingPath } from "@app/common/features/core/utils/demo-mode/landing-demo-routing";
import {
  ANONYMOUS_LANDING_DEMO_QUERY_PARAM,
  ANONYMOUS_LANDING_DEMO_QUERY_VALUE,
  LANDING_DEMO_CONVERSION_QUERY_PARAM,
  LANDING_DEMO_CONVERSION_QUERY_VALUE,
} from "@app/common/features/demo-mode/types";
import { GetStartedPageLogic } from "./logic";
import type { GetStartedPageLogicDependencies } from "./get-started-types";
import { DEFAULT_QUESTIONNAIRE } from "./get-started-helpers";

const STARTED_AT = "2026-12-01T10:00:00.000Z";
const TUTORIAL_SEARCH = "?extensionOnboarding=1";
const LANDING_DEMO_SEARCH = `?${new URLSearchParams({
  [ANONYMOUS_LANDING_DEMO_QUERY_PARAM]: ANONYMOUS_LANDING_DEMO_QUERY_VALUE,
  [LANDING_DEMO_CONVERSION_QUERY_PARAM]: LANDING_DEMO_CONVERSION_QUERY_VALUE,
}).toString()}`;

/** The last question page for a user whose browser has the extension; the save waits for `finishSave`. */
async function setupLastQuestionPage(search: string) {
  const startedPath: OnboardingPathDoc = {
    version: 3,
    status: "in_progress",
    questionnaire: DEFAULT_QUESTIONNAIRE,
    progress: { "extension-tutorial-started": STARTED_AT },
  };
  const globalState = {
    user: { id: "user-1", onboardingPath: startedPath },
    hasAuthSession: true,
  };
  const savedPaths: OnboardingPathDoc[] = [];
  let finishSave!: () => void;
  const saveAllowed = new Promise<void>((resolve) => {
    finishSave = resolve;
  });
  const context = {
    globalState,
    globalLogic: {
      setCurrentUser: (user: typeof globalState.user) => {
        globalState.user = user;
      },
    },
    bgModules: {
      onboarding: {
        startExtensionTutorial: async () => null,
        saveCurrentOnboardingPath: async (path: OnboardingPathDoc) => {
          await saveAllowed;
          savedPaths.push(path);
          return path;
        },
      },
    },
  } as unknown as GetStartedPageLogicDependencies["context"];
  const navigate = vi.fn();
  const logic = new GetStartedPageLogic({
    startKindleImportLogin: async () => undefined,
    preloadDashboard: async () => undefined,
    initialInputs: {
      context,
      location: {
        pathname: "/get-started",
        search,
        hash: "",
        state: null,
        key: "default",
      },
      navigate,
      user: context.globalState.user,
      hasAuthSession: true,
    },
  });
  await logic.initialize();
  // The first check of the route runs in the background; let it end first.
  await new Promise((resolve) => setTimeout(resolve));
  logic.setCurrentQuestionPage(1);
  return { logic, navigate, savedPaths, finishSave };
}

describe("GetStartedPageLogic when the page closes during the last save", () => {
  const assignLocation = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("window", { location: { assign: assignLocation } });
    vi.stubGlobal("document", {
      getElementById: (id: string) => (id === "memex-installed" ? {} : null),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    assignLocation.mockReset();
  });

  it("opens the extension tutorial after the save", async () => {
    const page = await setupLastQuestionPage(TUTORIAL_SEARCH);
    const finished = page.logic.handleNext();
    expect(assignLocation).not.toHaveBeenCalled();
    page.finishSave();
    await finished;

    expect(page.savedPaths).toHaveLength(1);
    expect(assignLocation).toHaveBeenCalledTimes(1);
    await page.logic.cleanup();
  });

  it("saves the answers but does not open the extension tutorial from a closed page", async () => {
    const page = await setupLastQuestionPage(TUTORIAL_SEARCH);
    const finished = page.logic.handleNext();
    void page.logic.cleanup();
    page.finishSave();
    await finished;
    await vi.waitFor(() => expect(page.savedPaths).toHaveLength(1));
    await page.logic.cleanup();

    expect(page.savedPaths[0]?.progress.questionnaire).toBeDefined();
    expect(assignLocation).not.toHaveBeenCalled();
    expect(page.navigate).not.toHaveBeenCalled();
  });

  it("opens the pricing page of the landing demo after the save", async () => {
    const page = await setupLastQuestionPage(LANDING_DEMO_SEARCH);
    const finished = page.logic.handleNext();
    page.finishSave();
    await finished;

    expect(page.savedPaths).toHaveLength(1);
    expect(page.navigate).toHaveBeenCalledWith(buildLandingDemoPricingPath(), {
      replace: true,
    });
    await page.logic.cleanup();
  });

  it("saves the answers but does not open the pricing page from a closed page", async () => {
    const page = await setupLastQuestionPage(LANDING_DEMO_SEARCH);
    const finished = page.logic.handleNext();
    void page.logic.cleanup();
    page.finishSave();
    await finished;
    await vi.waitFor(() => expect(page.savedPaths).toHaveLength(1));
    await page.logic.cleanup();

    expect(page.navigate).not.toHaveBeenCalled();
  });
});
