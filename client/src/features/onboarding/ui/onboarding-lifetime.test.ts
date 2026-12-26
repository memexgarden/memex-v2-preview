import { resolveOnboardingState } from "@app/common/features/core/utils/onboarding/onboarding-flow";
import { expect, it, onTestFinished, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { ONBOARDING_DASHBOARD_SEARCH_URL } from "@app/common/features/core/utils/onboarding/onboarding-tutorial-urls";
import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { KeyedSavesPlugin } from "@/features/core/logic/keyed-saves-plugin";
import {
  OnboardingGlobalPlugin,
  type OnboardingGlobalLogicPluginDependencies,
} from "./onboarding-global-plugin";
import { ResumeOverlayLogic } from "./resume-overlay-logic";
import { startedPath } from "./test-resume-overlay-logic";

type PluginEvent = Parameters<
  Parameters<OnboardingGlobalLogicPluginDependencies["events"]["listen"]>[0]
>[0];

async function setupTest({
  path = startedPath(["web"]),
  currentUrl = "https://en.wikipedia.org/wiki/Memex",
} = {}) {
  const app = await setupSharedReadApp();
  const { sql, first, globalLogic, modules, logger } = app;
  await sql.query(
    "update public.user_profiles set onboarding_path=$1::jsonb where id=$2",
    [JSON.stringify(path), first.user.id],
  );
  const stored = async () =>
    (
      await sql.query<{ onboarding_path: OnboardingPathDoc }>(
        "select onboarding_path from public.user_profiles where id=$1",
        [first.user.id],
      )
    ).rows[0].onboarding_path;
  const marker = document.createElement("div");
  marker.id = "memex-installed";
  document.body.append(marker);
  const tracked: (OnboardingPathDoc | null)[] = [];
  const saves = new KeyedSavesPlugin({ services: { logger } });
  const logic = new OnboardingGlobalPlugin({
    logger,
    events: new EventEmitter<PluginEvent>(),
    onboarding: modules.onboarding.remoteInterface,
    getCurrentUserId: () => globalLogic.state.user?.id,
    getUserOnboardingPath: () => undefined,
    getCurrentUrl: () => currentUrl,
    applyTrackedOnboardingPath: (value) => {
      tracked.push(value);
    },
    captureError: (error, context) =>
      modules.errorHandling.events.emitDetached({
        type: "captureError",
        error,
        options: { context, errorClass: "yellow" },
      }),
    saveProgress: (key, work) => saves.save(key, work),
  });
  await logic.initialize();
  onTestFinished(() => logic.cleanup());
  return { ...app, logic, tracked, stored, path };
}

it("drops the previous account's read when the account changes", async () => {
  const {
    logic,
    tracked,
    holdNext,
    second,
    secondUser,
    switchTo,
    globalLogic,
  } = await setupTest();
  const gate = holdNext("user_profiles");
  const read = logic.refreshForCurrentPage();
  await gate.reached;
  await switchTo(second);
  globalLogic.acceptAuthenticatedUser(secondUser);
  gate.release();
  await read;
  expect(tracked).toEqual([]);
}, 30000);

it("uses the latest refresh while an older response is pending", async () => {
  const { logic, tracked, holdNext, storage, sql, first } = await setupTest();
  const gate = holdNext("user_profiles");
  const read = logic.refreshForCurrentPage();
  await gate.reached;
  await sql.query(
    "update public.user_profiles set onboarding_path=jsonb_set(onboarding_path,'{status}','\"aborted\"') where id=$1",
    [first.user.id],
  );
  storage.user.clearUserCache(first.user.id);
  await logic.refreshForCurrentPage();
  gate.release();
  await read;
  expect(tracked.map((value) => value?.status)).toEqual(["aborted"]);
}, 30000);

it("stores a submitted substep after the plugin closes", async () => {
  const { logic, stored, holdNext, storage, tracked } = await setupTest();
  await logic.refreshForCurrentPage();
  expect(logic.state.isActiveOnboardingPage).toBe(true);
  expect((await stored()).progress["search-terms"]).toBeUndefined();
  storage.user.clearUserCache();
  const gate = holdNext("user_profiles");
  const save = logic.completeSubsteps(["search-terms"]);
  await gate.reached;
  await logic.cleanup();
  gate.release();
  await save;
  expect((await stored()).progress["search-terms"]).toBeTruthy();
  expect(tracked).toHaveLength(1);
}, 30000);

it("skips a queued substep when the account changes", async () => {
  const { logic, holdNext, storage, globalLogic, secondUser, tracked } =
    await setupTest();
  await logic.refreshForCurrentPage();
  storage.user.clearUserCache();
  const gate = holdNext("user_profiles");
  const saving = logic.completeSubsteps(["search-terms"]);
  await gate.reached;
  const queued = logic.completeSubsteps(["search-terms"]);
  globalLogic.acceptAuthenticatedUser(secondUser);
  gate.release();

  await expect(saving).resolves.toMatchObject({
    progress: { "search-terms": expect.any(String) },
  });
  await expect(queued).resolves.toBeNull();
  expect(tracked).toHaveLength(1);
}, 30000);

it("reports a failed substep once after the plugin closes", async () => {
  const { logic, holdNext, storage, tracked, modules } = await setupTest();
  const reports: unknown[] = [];
  modules.errorHandling.events.listen((event) => void reports.push(event));
  await logic.refreshForCurrentPage();
  storage.user.clearUserCache();
  const gate = holdNext("user_profiles");
  const save = logic.completeSubsteps(["search-terms"]);
  await gate.reached;
  await logic.cleanup();
  gate.fail(new Error("offline"));

  await expect(save).resolves.toBeNull();
  expect(tracked).toHaveLength(1);
  expect(reports).toMatchObject([
    {
      type: "captureError",
      options: { context: "Failed to complete onboarding substeps" },
    },
  ]);
}, 30000);

it("stores a resume for its original account without navigating a restarted overlay", async () => {
  const { modules, globalLogic, logger, sql, first, stored, holdNext } =
    await setupTest();
  const path = startedPath(["web"], {
    "overlay-paused": first.user.created_at,
  });
  await sql.query(
    "update public.user_profiles set onboarding_path=$1::jsonb where id=$2",
    [JSON.stringify(path), first.user.id],
  );
  expect((await stored()).progress["overlay-paused"]).toBe(
    first.user.created_at,
  );
  const overlay = await setupOverlay({ modules, globalLogic, logger, path });
  const gate = holdNext("user_profiles");
  const resume = overlay.continue({
    path,
    isPersistedPaused: true,
    currentStepId: "content-web",
  });
  await gate.reached;
  await overlay.cleanup();
  await overlay.initialize();
  gate.release();
  await resume;
  expect((await stored()).progress["overlay-paused"]).toBeUndefined();
  expect(overlay.state.preferredStepId).toBeNull();
}, 30000);

async function setupOverlay({
  modules,
  globalLogic,
  logger,
  path,
}: Pick<
  Awaited<ReturnType<typeof setupTest>>,
  "modules" | "globalLogic" | "logger" | "path"
>) {
  const context = {
    globalLogic,
    get globalState() {
      return globalLogic.state;
    },
    services: { logger },
    bgModules: {
      onboarding: modules.onboarding.remoteInterface,
      errorHandling: modules.errorHandling,
    },
  };
  const overlay = new ResumeOverlayLogic({
    initialInputs: {
      context,
      path,
      browserWindow: window,
      currentHref: window.location.href,
      isActivationIntroContext: false,
      hasNoActionableTutorialSteps: false,
    },
  });
  await overlay.initialize();
  onTestFinished(() => overlay.cleanup());

  return overlay;
}

it("does not apply a saved search step to another account", async () => {
  const app = await setupTest();
  const { first, globalLogic, secondUser, sql, stored, holdNext } = app;
  const path = startedPath(["web"], {
    "save-page-web": first.user.created_at,
    "annotation-web-highlight": first.user.created_at,
    "content-web": first.user.created_at,
  });
  await sql.query(
    "update public.user_profiles set onboarding_path=$1::jsonb where id=$2",
    [JSON.stringify(path), first.user.id],
  );
  const overlay = await setupOverlay({ ...app, path });
  expect((await stored()).progress["search-terms"]).toBeUndefined();
  const gate = holdNext("user_profiles");
  const pending = overlay.nextSearchSubstep({
    path,
    displayStepId: "search",
    displayStep: resolveOnboardingState({ path }).steps.search!,
    isViewingNonTutorialCurrentStep: false,
    resolvedCurrentStepId: "search",
    currentStepRequiresAction: false,
    nextTutorialStepId: null,
  });
  await gate.reached;
  globalLogic.acceptAuthenticatedUser(secondUser);
  gate.release();
  await pending;
  expect((await stored()).progress["search-terms"]).toBeTruthy();
  expect(globalLogic.state.user?.onboardingPath).toEqual(
    secondUser.onboardingPath,
  );
}, 30000);

it("keeps the tutorial and its polls when polls fail, and reports it once", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  onTestFinished(() => void vi.useRealTimers());
  const { logic, tracked, path, storage, holdNext, modules } = await setupTest({
    path: startedPath(["pdf"]),
    currentUrl: ONBOARDING_DASHBOARD_SEARCH_URL,
  });
  const reports: unknown[] = [];
  modules.errorHandling.events.listen((event) => void reports.push(event));
  await logic.refreshForCurrentPage();
  // The plugin loads the steps first. It polls on the PDF step.
  await vi.dynamicImportSettled();
  expect(logic.state.isActiveOnboardingPage).toBe(true);

  const poll = async (isOnline: boolean) => {
    storage.user.clearUserCache();
    const gate = holdNext("user_profiles");
    vi.advanceTimersByTime(3_000);
    await gate.reached;
    if (isOnline) gate.release();
    else gate.fail(new Error("offline"));
    while (logic.state.refreshPathState === "running") {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    return logic.state.refreshPathState;
  };

  expect(await poll(false)).toBe("error");
  expect(await poll(false)).toBe("error");
  expect(logic.state.isActiveOnboardingPage).toBe(true);
  expect(tracked.at(-1)).toEqual(path);
  expect(reports).toHaveLength(1);

  expect(await poll(true)).toBe("success");
  expect(await poll(false)).toBe("error");
  expect(reports).toHaveLength(2);
}, 30000);
