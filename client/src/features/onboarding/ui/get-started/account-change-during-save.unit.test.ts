import { expect, it, onTestFinished, vi } from "vitest";
import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";
import {
  holdCloudCalls,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { STARTED_AT, startedPath } from "../test-resume-overlay-logic";
import { GetStartedPageLogic } from "./logic";

/** The page of the first of two accounts, with the real background and database. */
async function openPage({
  path,
  hash,
}: {
  path: OnboardingPathDoc;
  hash: string;
}) {
  const app = await setupSharedReadApp();
  const { globalLogic, bgModules, sql } = app;
  const marker = document.createElement("div");
  marker.id = "memex-installed";
  document.body.append(marker);
  await sql.query(
    "update public.user_profiles set onboarding_path = $2::jsonb where id = $1",
    [app.firstUser.id, JSON.stringify(path)],
  );
  const user = { ...app.firstUser, onboardingPath: path };
  globalLogic.acceptAuthenticatedUser(user);

  const navigate = vi.fn();
  const logic = new GetStartedPageLogic({
    startKindleImportLogin: async () => undefined,
    preloadDashboard: async () => undefined,
    initialInputs: {
      context: {
        get globalState() {
          return globalLogic.state;
        },
        globalLogic,
        bgModules,
      },
      location: { pathname: "/get-started", search: "", hash },
      navigate,
      user,
      hasAuthSession: true,
    },
  } as never);
  await logic.initialize();
  onTestFinished(() => logic.cleanup());
  return {
    ...app,
    logic,
    navigate,
    signInSecond: async () => {
      await app.switchTo(app.second);
      globalLogic.acceptAuthenticatedUser(app.secondUser);
      navigate.mockClear();
    },
    storedPath: async (userId: string) => {
      const { rows } = await sql.query<{
        onboarding_path: OnboardingPathDoc;
      }>("select onboarding_path from public.user_profiles where id = $1", [
        userId,
      ]);
      return rows[0].onboarding_path;
    },
  };
}

it("does not give the next account the completed onboarding and its plan", async () => {
  const path = startedPath(["web"]);
  const page = await openPage({ path, hash: "#integrations" });
  const completions = holdCloudCalls(page.cloud, "complete-onboarding");
  const finished = page.logic.handleContinueIntegrations();
  const { reply } = await completions.next();

  await page.signInSecond();
  reply.resolve({
    path: { ...path, status: "completed" },
    entitlements: { status: "active", usageBalancePaygMicros: 5_000_000 },
  });
  await finished;

  const { user } = page.globalLogic.state;
  expect(user?.id).toBe(page.secondUser.id);
  expect(user?.onboardingPath).toBeUndefined();
  expect(user?.entitlements).toBeUndefined();
  expect(page.navigate).not.toHaveBeenCalled();
}, 30000);

it("does not give the next account the saved mobile app step", async () => {
  const path = startedPath(
    ["web"],
    { "content-web": STARTED_AT, search: STARTED_AT },
    ["mobile-app"],
  );
  const page = await openPage({ path, hash: "#mobile-app" });
  page.storage.user.clearUserCache();
  const read = page.holdNext("user_profiles");
  const finished = page.logic.handleContinueMobileApp();
  await read.reached;
  const save = page.holdNext("user_profiles");
  read.release();
  await save.reached;

  await page.signInSecond();
  save.release();
  await finished;

  expect(
    (await page.storedPath(page.firstUser.id)).progress["mobile-app-share"],
  ).toBeDefined();
  expect(await page.storedPath(page.secondUser.id)).toEqual({});
  expect(page.globalLogic.state.user?.id).toBe(page.secondUser.id);
  expect(page.globalLogic.state.user?.onboardingPath).toBeUndefined();
  expect(page.navigate).not.toHaveBeenCalled();
}, 30000);
