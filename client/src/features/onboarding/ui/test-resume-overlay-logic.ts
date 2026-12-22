import { vi } from "vitest";
import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";
import {
  OnboardingResumeOverlayLogic,
  type OnboardingResumeOverlayLogicDependencies,
} from "./resume-overlay-logic";

export const USER_ID = "user-1";
export const STARTED_AT = "2026-12-01T10:00:00.000Z";

export function startedPath(
  savingTargets: OnboardingPathDoc["questionnaire"]["savingTargets"],
  progress: OnboardingPathDoc["progress"] = {},
  features: OnboardingPathDoc["questionnaire"]["features"] = [],
): OnboardingPathDoc {
  return {
    version: 3,
    status: "in_progress",
    questionnaire: {
      features,
      savingTargets,
      integrations: [],
      customIntegrationText: null,
      goals: [],
      customGoalText: null,
      customSavingTargetText: null,
    },
    progress: {
      questionnaire: STARTED_AT,
      "extension-tutorial-started": STARTED_AT,
      ...progress,
    },
  };
}

type Rect = { left: number; top: number; width: number; height: number };

/** A fake window with real timers and one element for each given selector. */
function createWindow(elements: Map<string, Rect>) {
  const assigned: string[] = [];
  const close = vi.fn();
  const intervals = new Set<number>();
  const browserWindow = {
    innerWidth: 1000,
    innerHeight: 800,
    document: {
      querySelector: (selector: string) => {
        const rect = elements.get(selector);
        return rect
          ? {
              getBoundingClientRect: () => ({
                ...rect,
                right: rect.left + rect.width,
                bottom: rect.top + rect.height,
              }),
            }
          : null;
      },
    },
    location: { assign: (url: string) => assigned.push(url) },
    close,
    setTimeout: (callback: () => void, delay: number) =>
      setTimeout(callback, delay),
    clearTimeout: (id: number) => clearTimeout(id),
    setInterval: (callback: () => void, delay: number) => {
      const id = setInterval(callback, delay) as unknown as number;
      intervals.add(id);
      return id;
    },
    clearInterval: (id: number) => {
      intervals.delete(id);
      clearInterval(id);
    },
  } as unknown as Window;
  return { browserWindow, assigned, close, intervals };
}

export function setupResumeOverlayLogic(options: {
  path: OnboardingPathDoc | null;
  currentHref?: string;
  isActivationIntroContext?: boolean;
}) {
  const elements = new Map<string, Rect>();
  const page = createWindow(elements);
  const globalState = { user: { id: USER_ID } as { id: string } | null };
  const savePath = vi.fn(
    async (path: OnboardingPathDoc, _options?: { expectedUserId: string }) =>
      path,
  );
  const completeSubsteps = vi.fn(
    async (_params: { substepIds: string[] }) => options.path,
  );
  const completeOnboarding = vi.fn(
    async (): Promise<{ path: OnboardingPathDoc | null } | null> => ({
      path: options.path,
    }),
  );
  const closeCurrentTab = vi.fn(async () => undefined);
  const updateOnboardingPath = vi.fn();
  const logError = vi.fn();
  const reported: string[] = [];
  const inputs = {
    context: {
      globalState,
      globalLogic: { updateOnboardingPath },
      services: { logger: { error: logError } },
      bgModules: {
        onboarding: {
          saveCurrentOnboardingPath: savePath,
          completeSubsteps,
          completeCurrentOnboarding: completeOnboarding,
          closeCurrentTab,
        },
        errorHandling: {
          events: {
            emitDetached: (event: { options: { context: string } }) =>
              reported.push(event.options.context),
          },
        },
      },
    },
    browserWindow: page.browserWindow,
    currentHref: options.currentHref ?? "https://example.com/",
    path: options.path,
    isActivationIntroContext: options.isActivationIntroContext ?? false,
    hasNoActionableTutorialSteps: false,
  } as unknown as OnboardingResumeOverlayLogicDependencies;

  return {
    logic: new OnboardingResumeOverlayLogic({ initialInputs: inputs }),
    inputs,
    elements,
    globalState,
    savePath,
    completeSubsteps,
    completeOnboarding,
    closeCurrentTab,
    updateOnboardingPath,
    logError,
    reported,
    ...page,
  };
}
