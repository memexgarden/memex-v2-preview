// @vitest-environment happy-dom
import { KeyedSavesPlugin } from "@/features/core/logic/keyed-saves-plugin";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { ONBOARDING_DASHBOARD_SEARCH_URL } from "@app/common/features/core/utils/onboarding/onboarding-tutorial-urls";
import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";
import { expect, it, onTestFinished, vi } from "vitest";
import { setupLogicTest } from "@/features/core/tests/full-application";
import type { OnboardingBackgroundEvent } from "../logic/types";
import {
  setupOnboardingBackgroundLogic,
  startedPath,
} from "../logic/test-onboarding-background-logic";
import {
  OnboardingGlobalPlugin,
  type OnboardingGlobalLogicPluginDependencies,
} from "./onboarding-global-plugin";

type PluginEvent = Parameters<
  Parameters<OnboardingGlobalLogicPluginDependencies["events"]["listen"]>[0]
>[0];

const PATH: OnboardingPathDoc = {
  version: 3,
  status: "aborted",
  questionnaire: {
    features: [],
    savingTargets: [],
    integrations: [],
    customIntegrationText: null,
  },
  progress: {},
};

async function setup(
  readPath: () => Promise<OnboardingPathDoc | null>,
  currentUrl = "https://en.wikipedia.org/wiki/Memex",
) {
  const saves = new KeyedSavesPlugin();
  const captured: unknown[] = [];
  const logger = new MemoryLoggerService();
  const trackedPaths: (OnboardingPathDoc | null)[] = [];
  const { logic } = await setupLogicTest(
    { skipInitialization: true },
    () =>
      new OnboardingGlobalPlugin({
        saveProgress: (key, work) => saves.save(key, work),
        logger,
        captureError: (error, context) => {
          captured.push({ error, context });
        },
        events: new EventEmitter<PluginEvent>(),
        onboarding: {
          events: new EventEmitter<OnboardingBackgroundEvent>(),
          getCurrentOnboardingPath: readPath,
          completeSubsteps: async () => null,
          trackContentSaved: async () => null,
        },
        getCurrentUrl: () => currentUrl,
        getCurrentUserId: () => "me",
        // The profile did not load, so the plugin reads the path itself.
        getUserOnboardingPath: () => undefined,
        applyTrackedOnboardingPath: (path) => void trackedPaths.push(path),
      }),
  );
  return { logic, logger, trackedPaths, captured };
}

it("applies the path that it reads", async () => {
  const { logic, logger, trackedPaths } = await setup(async () => PATH);
  await logic.initialize();
  await logic.refreshForCurrentPage();

  expect(trackedPaths.at(-1)).toEqual(PATH);
  expect(logic.state.refreshPathState).toBe("success");
  expect(logger.entries).toEqual([]);
});

it("logs a failed read and shows the error", async () => {
  const error = new Error("offline");
  const { logic, logger, trackedPaths, captured } = await setup(() =>
    Promise.reject(error),
  );
  await logic.initialize();
  await logic.refreshForCurrentPage();

  expect(captured).toEqual([
    { error, context: "Failed to sync onboarding state" },
  ]);
  expect(trackedPaths).toEqual([]);
  expect(logic.state).toMatchObject({
    refreshPathState: "error",
    refreshPathError: "offline",
  });
  expect(logger.entries.at(-1)).toMatchObject({
    level: "error",
    message: "Failed to sync onboarding state",
    fields: { error },
  });
});

it("applies and logs nothing when it stops during the read", async () => {
  let fail!: (error: Error) => void;
  const { logic, logger, trackedPaths } = await setup(
    () => new Promise((_, reject) => (fail = reject)),
  );
  await logic.initialize();
  const refresh = logic.refreshForCurrentPage();
  const stopped = logic.cleanup();
  fail(new Error("offline"));
  await Promise.all([refresh, stopped]);

  expect(trackedPaths).toEqual([]);
  expect(logger.entries).toEqual([]);
});

it("keeps the tutorial and its polls when polls fail, and reports it once", async () => {
  vi.useFakeTimers();
  const marker = document.createElement("div");
  marker.id = "memex-installed";
  document.body.append(marker);
  onTestFinished(() => {
    marker.remove();
    vi.useRealTimers();
  });
  const path = startedPath(["pdf"]);
  let isOnline = true;
  let readCount = 0;
  const background = setupOnboardingBackgroundLogic({
    path,
    onReadSession: () => {
      readCount += 1;
      if (!isOnline) throw new Error("offline");
    },
  });
  const { logic, trackedPaths, captured } = await setup(
    background.logic.getCurrentOnboardingPath,
    ONBOARDING_DASHBOARD_SEARCH_URL,
  );
  await logic.initialize();
  await logic.refreshForCurrentPage();
  // The plugin loads the steps first. It polls on the PDF step.
  await vi.dynamicImportSettled();
  expect(logic.state.isActiveOnboardingPage).toBe(true);

  isOnline = false;
  await vi.advanceTimersByTimeAsync(9_000);

  expect(readCount).toBe(4);
  expect(logic.state).toMatchObject({
    isActiveOnboardingPage: true,
    refreshPathState: "error",
  });
  expect(trackedPaths.at(-1)).toEqual(path);
  expect(captured).toHaveLength(1);

  isOnline = true;
  await vi.advanceTimersByTimeAsync(3_000);
  expect(logic.state.refreshPathState).toBe("success");
  isOnline = false;
  await vi.advanceTimersByTimeAsync(3_000);
  expect(captured).toHaveLength(2);
  await logic.cleanup();
});
