import type { DetachedWindowAPI } from "happy-dom";
import { expect, it } from "vitest";
import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";
import {
  ANONYMOUS_LANDING_DEMO_QUERY_PARAM,
  ANONYMOUS_LANDING_DEMO_QUERY_VALUE,
  LANDING_DEMO_CONVERSION_QUERY_PARAM,
  LANDING_DEMO_CONVERSION_QUERY_VALUE,
} from "@app/common/features/demo-mode/types";
import { buildLandingDemoPricingPath } from "@app/common/features/core/utils/demo-mode/landing-demo-routing";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import { setupLogicTest } from "@/features/core/tests/full-application";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { STARTED_AT, startedPath } from "../test-resume-overlay-logic";
import { GetStartedPageLogic } from "./logic";

const TUTORIAL_SEARCH = "?extensionOnboarding=1";
const LANDING_DEMO_SEARCH = `?${new URLSearchParams({
  [ANONYMOUS_LANDING_DEMO_QUERY_PARAM]: ANONYMOUS_LANDING_DEMO_QUERY_VALUE,
  [LANDING_DEMO_CONVERSION_QUERY_PARAM]: LANDING_DEMO_CONVERSION_QUERY_VALUE,
}).toString()}`;

/** Submits the last question page and stops while the save of the answers runs. */
async function submitLastQuestionPage(search: string) {
  const app = await setupSharedReadApp();
  const { sql, first, firstUser, globalLogic, bgModules, holdNext } = app;
  // A page change sets the address, but loads nothing.
  (
    window as typeof window & { happyDOM: DetachedWindowAPI }
  ).happyDOM.settings.navigation.disableMainFrameNavigation = true;
  const marker = document.createElement("div");
  marker.id = "memex-installed";
  document.body.append(marker);

  const path: OnboardingPathDoc = {
    ...startedPath(["web"]),
    progress: { "extension-tutorial-started": STARTED_AT },
  };
  await sql.query(
    "update public.user_profiles set onboarding_path=$1::jsonb where id=$2",
    [JSON.stringify(path), first.user.id],
  );
  const user = { ...firstUser, onboardingPath: path };
  globalLogic.acceptAuthenticatedUser(user);
  const context: ExtUIContextType = {
    services: app.uiServices,
    bgModules,
    globalLogic,
    get globalState() {
      return globalLogic.state;
    },
    events: globalLogic.events,
    uiCapabilities: createAppUICapabilities(),
  };
  const routes: unknown[] = [];
  const { logic } = await setupLogicTest(
    {},
    () =>
      new GetStartedPageLogic({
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
          navigate: (to: unknown) => void routes.push(to),
          user,
          hasAuthSession: true,
        },
      }),
  );
  if (search === TUTORIAL_SEARCH) {
    await expect
      .poll(() => logic.state.extensionTutorialStartState)
      .toBe("success");
  }
  logic.setCurrentQuestionPage(1);

  app.storage.user.clearUserCache();
  const gate = holdNext("user_profiles");
  const submitted = logic.handleNext();
  await gate.reached;
  return {
    logic,
    routes,
    startAddress: window.location.href,
    finishSave: async () => {
      gate.release();
      await submitted;
    },
    storedQuestionnaireTime: async () =>
      (
        await sql.query<{ onboarding_path: OnboardingPathDoc }>(
          "select onboarding_path from public.user_profiles where id=$1",
          [first.user.id],
        )
      ).rows[0].onboarding_path.progress.questionnaire,
  };
}

it("opens the extension tutorial after the answers are stored", async () => {
  const page = await submitLastQuestionPage(TUTORIAL_SEARCH);
  await page.finishSave();
  expect(await page.storedQuestionnaireTime()).toBeTruthy();
  expect(window.location.href).not.toBe(page.startAddress);
}, 30000);

it("stores the answers but opens no tutorial when the page closes during the save", async () => {
  const page = await submitLastQuestionPage(TUTORIAL_SEARCH);
  const closed = page.logic.cleanup();
  await page.finishSave();
  await closed;
  await expect.poll(page.storedQuestionnaireTime).toBeTruthy();
  expect(window.location.href).toBe(page.startAddress);
  expect(page.routes).toEqual([]);
}, 30000);

it("opens the pricing page of the landing demo after the answers are stored", async () => {
  const page = await submitLastQuestionPage(LANDING_DEMO_SEARCH);
  await page.finishSave();
  expect(await page.storedQuestionnaireTime()).toBeTruthy();
  expect(page.routes).toEqual([buildLandingDemoPricingPath()]);
}, 30000);

it("stores the answers but opens no pricing page when the page closes during the save", async () => {
  const page = await submitLastQuestionPage(LANDING_DEMO_SEARCH);
  const closed = page.logic.cleanup();
  await page.finishSave();
  await closed;
  await expect.poll(page.storedQuestionnaireTime).toBeTruthy();
  expect(page.routes).toEqual([]);
}, 30000);
