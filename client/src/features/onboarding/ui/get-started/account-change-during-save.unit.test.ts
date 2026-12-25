import { expect, it, onTestFinished, vi } from "vitest";
import { installExpectedConsoleCallTracker } from "@app/common/features/core/utils/expected-console";
import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";
import {
  holdCloudCalls,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { STARTED_AT, startedPath } from "../test-resume-overlay-logic";
import type { GetStartedPageLogicDependencies } from "./get-started-types";
import { GetStartedPageLogic } from "./logic";

function expectConsoleError(messageMatches: RegExp) {
  const tracker = installExpectedConsoleCallTracker([
    { id: "failure", method: "error", messageMatches, maxCalls: 1 },
  ]);
  onTestFinished(() => tracker.restore());
  return tracker;
}

/** The page of the first of two accounts, with the real background and database. */
async function openPage({
  path,
  hash = "",
  search = "",
  extensionInstalled = true,
  startKindleImportLogin = async () => undefined,
}: {
  path: OnboardingPathDoc | null;
  hash?: string;
  search?: string;
  extensionInstalled?: boolean;
  startKindleImportLogin?: () => Promise<void>;
}) {
  const app = await setupSharedReadApp();
  const { globalLogic, bgModules, sql } = app;
  const initializations = holdCloudCalls(app.cloud, "initialize-user");
  if (extensionInstalled) {
    const marker = document.createElement("div");
    marker.id = "memex-installed";
    document.body.append(marker);
  }
  await sql.query(
    "update public.user_profiles set onboarding_path = $2::jsonb where id = $1",
    [app.firstUser.id, JSON.stringify(path)],
  );
  const user = { ...app.firstUser, onboardingPath: path ?? undefined };
  globalLogic.acceptAuthenticatedUser(user);

  const navigate = vi.fn();
  const inputs = {
    context: {
      get globalState() {
        return globalLogic.state;
      },
      globalLogic,
      bgModules,
    },
    location: { pathname: "/get-started", search, hash },
    navigate,
    user,
    hasAuthSession: true,
  } as unknown as GetStartedPageLogicDependencies;
  const logic = new GetStartedPageLogic({
    startKindleImportLogin,
    preloadDashboard: async () => undefined,
    initialInputs: inputs,
  } as never);
  await logic.initialize();
  onTestFinished(() => logic.cleanup());
  return {
    ...app,
    logic,
    inputs,
    initializations,
    navigate,
    /** Holds the write of the next save of the first account. */
    holdNextWrite: () => {
      app.storage.user.clearUserCache();
      const read = app.holdNext("user_profiles");
      return async () => {
        await read.reached;
        const write = app.holdNext("user_profiles");
        read.release();
        await write.reached;
        return write;
      };
    },
    /** The page closes and opens again, as React does with a kept page. */
    openAgain: async () => {
      await logic.cleanup();
      await logic.initialize();
      navigate.mockClear();
    },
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
  const nextWrite = page.holdNextWrite();
  const finished = page.logic.handleContinueMobileApp();
  const save = await nextWrite();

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

it("stores the mobile app step but does not move a page that opened again", async () => {
  const page = await openPage({
    path: startedPath(
      ["web"],
      { "content-web": STARTED_AT, search: STARTED_AT },
      ["mobile-app", "api-mcp"],
    ),
    hash: "#mobile-app",
  });
  const nextWrite = page.holdNextWrite();
  const finished = page.logic.handleContinueMobileApp();
  const save = await nextWrite();

  await page.openAgain();
  save.release();
  await finished;

  expect(
    (await page.storedPath(page.firstUser.id)).progress["mobile-app-share"],
  ).toBeDefined();
  expect(page.navigate).not.toHaveBeenCalled();
}, 30000);

it("completes the onboarding but does not move a page that opened again", async () => {
  const path = startedPath(["web"]);
  const page = await openPage({ path, hash: "#integrations" });
  const completions = holdCloudCalls(page.cloud, "complete-onboarding");
  const finished = page.logic.handleContinueIntegrations();
  const { reply } = await completions.next();

  await page.openAgain();
  reply.resolve({ path: { ...path, status: "completed" }, entitlements: {} });
  await finished;

  expect(page.globalLogic.state.user?.onboardingPath?.status).toBe("completed");
  expect(page.navigate).not.toHaveBeenCalled();
}, 30000);

it("does not open the dashboard of the next account after a Kindle login", async () => {
  const login = Promise.withResolvers<void>();
  const page = await openPage({
    path: startedPath(["web"]),
    search: "?kindleImport=1",
    startKindleImportLogin: () => login.promise,
  });

  await page.signInSecond();
  login.resolve();
  await vi.waitFor(() =>
    expect(page.logic.state.kindleLoginState).toBe("success"),
  );
  await page.logic.cleanup();

  expect(page.navigate).not.toHaveBeenCalled();
}, 30000);

it("opens the dashboard one time when the page opens again during the Kindle login", async () => {
  const login = Promise.withResolvers<void>();
  const startKindleImportLogin = vi.fn(() => login.promise);
  const page = await openPage({
    path: startedPath(["web"]),
    search: "?kindleImport=1",
    startKindleImportLogin,
  });

  await page.openAgain();
  login.resolve();
  await vi.waitFor(() => expect(page.navigate).toHaveBeenCalled());

  expect(startKindleImportLogin).toHaveBeenCalledOnce();
  expect(page.navigate).toHaveBeenCalledOnce();
}, 30000);

it("does not show a failed tutorial start to the next account", async () => {
  const path = startedPath(["web"]);
  delete path.progress["extension-tutorial-started"];
  const page = await openPage({ path });
  const nextWrite = page.holdNextWrite();
  page.logic.receiveInputs({
    ...page.inputs,
    location: { ...page.inputs.location, search: "?extensionOnboarding=1" },
  });
  const save = await nextWrite();

  await page.signInSecond();
  const expected = expectConsoleError(/Failed to start extension onboarding/);
  save.fail(new Error("offline"));
  await vi.waitFor(() =>
    expect(page.logic.state.extensionTutorialStartState).toBe("error"),
  );
  expected.assertExpectedCalls();

  expect(page.logic.state.validationErrors).toEqual({});
}, 30000);

/** Asks for the extension on its question page and stops during the save. */
async function installExtension() {
  const path = startedPath(["web"]);
  delete path.progress.questionnaire;
  const page = await openPage({ path, extensionInstalled: false });
  const installWindow = {
    opener: {},
    close: vi.fn(),
    location: { replace: vi.fn() },
  };
  vi.spyOn(window, "open").mockReturnValue(installWindow as never);
  page.logic.setCurrentQuestionPage(
    page.logic
      .getView(page.logic.state, page.inputs)
      .questionnairePageIds.indexOf("browser-extension"),
  );
  const nextWrite = page.holdNextWrite();
  const finished = page.logic.handleInstallExtension();
  return { ...page, installWindow, finished, save: await nextWrite() };
}

it("stores the answers but opens no store page for a page that opened again", async () => {
  const page = await installExtension();
  await page.openAgain();
  page.save.release();
  await page.finished;

  expect(
    (await page.storedPath(page.firstUser.id)).progress.questionnaire,
  ).toBeDefined();
  expect(page.installWindow.close).toHaveBeenCalled();
  expect(page.installWindow.location.replace).not.toHaveBeenCalled();
}, 30000);

it.each(["openAgain", "signInSecond"] as const)(
  "does not show a failed save before the install after %s",
  async (change) => {
    const page = await installExtension();
    await page[change]();
    const expected = expectConsoleError(
      /Failed to save onboarding before extension install/,
    );
    page.save.fail(new Error("offline"));
    await page.finished;
    expected.assertExpectedCalls();

    expect(page.installWindow.close).toHaveBeenCalled();
    expect(page.logic.state.validationErrors).toEqual({});
  },
  30000,
);

it("does not store the recovered onboarding of an account for the next one", async () => {
  const failure = expectConsoleError(/^Failed to recover onboarding path/);
  const page = await openPage({ path: null });
  await page.sql.query(
    "update public.user_profiles set onboarding_path = 'null' where id = $1",
    [page.secondUser.id],
  );
  const { reply } = await page.initializations.next();
  await page.signInSecond();
  reply.resolve({});
  await vi.waitFor(
    () => expect(page.logic.state.recoverPathState).not.toBe("running"),
    { timeout: 10_000 },
  );

  expect(await page.storedPath(page.secondUser.id)).toBeNull();
  expect(failure.getCallCount("failure")).toBe(1);
}, 30000);
