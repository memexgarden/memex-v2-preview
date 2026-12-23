import { KeyedSavesPlugin } from "@/features/core/logic/keyed-saves-plugin";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";
import { expect, it } from "vitest";
import { setupLogicTest } from "@/features/core/tests/full-application";
import type { OnboardingBackgroundEvent } from "../logic/types";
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

async function setup(readPath: () => Promise<OnboardingPathDoc | null>) {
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
        getCurrentUrl: () => "https://en.wikipedia.org/wiki/Memex",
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

it("logs a failed read, clears the path and shows the error", async () => {
  const error = new Error("offline");
  const { logic, logger, trackedPaths, captured } = await setup(() =>
    Promise.reject(error),
  );
  await logic.initialize();
  await logic.refreshForCurrentPage();

  expect(captured).toEqual([
    { error, context: "Failed to sync onboarding state" },
  ]);
  expect(trackedPaths.at(-1)).toBeNull();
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

it("replaces an unfinished read when the page refreshes", async () => {
  let finish!: (path: OnboardingPathDoc) => void;
  let reads = 0;
  const { logic, trackedPaths } = await setup(() =>
    ++reads === 1
      ? new Promise((resolve) => {
          finish = resolve;
        })
      : Promise.resolve(null),
  );
  await logic.initialize();
  const first = logic.refreshForCurrentPage();
  await logic.refreshForCurrentPage();
  finish(PATH);
  await first;
  expect(trackedPaths).toEqual([null]);
});
