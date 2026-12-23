// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import type { OnboardingPathDoc } from "@app/common/features/onboarding/types";
import { STARTED_AT, startedPath } from "../test-resume-overlay-logic";
import { GetStartedPageLogic } from "./logic";

afterEach(() => {
  document.body.replaceChildren();
});

type User = { id: string; onboardingPath?: OnboardingPathDoc };
const NEXT_USER: User = { id: "next-user", onboardingPath: startedPath([]) };

async function openPage({ user, hash = "" }: { user: User; hash?: string }) {
  const marker = document.createElement("div");
  marker.id = "memex-installed";
  document.body.append(marker);

  const globalState = { user, hasAuthSession: true };
  const setUser = (next: User) => {
    globalState.user = next;
  };
  const onboarding = {
    saveCurrentOnboardingPath: vi.fn(
      async (path: OnboardingPathDoc, _options?: { expectedUserId: string }) =>
        path,
    ),
    completeCurrentOnboarding: vi.fn(),
  };
  const auth = {
    refreshCurrentUser: vi.fn(async () => user),
    initializeUserFn: vi.fn(async () => undefined),
  };
  const navigate = vi.fn();
  const logic = new GetStartedPageLogic({
    startKindleImportLogin: async () => undefined,
    preloadDashboard: async () => undefined,
    initialInputs: {
      context: {
        globalState,
        globalLogic: {
          setCurrentUser: vi.fn(setUser),
          acceptAuthenticatedUser: vi.fn(setUser),
        },
        bgModules: { onboarding, auth },
      },
      location: { pathname: "/get-started", search: "", hash },
      navigate,
      user,
      hasAuthSession: true,
    },
  } as never);
  await logic.initialize();
  return { logic, onboarding, auth, globalState, navigate, setUser };
}

it("does not give the next account the completed onboarding and its plan", async () => {
  const page = await openPage({
    user: { id: "first-user", onboardingPath: startedPath(["web"]) },
    hash: "#integrations",
  });
  const completion = Promise.withResolvers<unknown>();
  page.onboarding.completeCurrentOnboarding.mockReturnValueOnce(
    completion.promise,
  );
  const finished = page.logic.handleContinueIntegrations();
  await vi.waitFor(() =>
    expect(page.onboarding.completeCurrentOnboarding).toHaveBeenCalledTimes(1),
  );
  page.navigate.mockClear();

  page.setUser(NEXT_USER);
  completion.resolve({
    path: { ...startedPath(["web"]), status: "completed" },
    entitlements: { status: "active", usageBalancePaygMicros: 5_000_000 },
  });
  await finished;

  expect(page.globalState.user).toBe(NEXT_USER);
  expect(page.navigate).not.toHaveBeenCalled();
  await page.logic.cleanup();
});

it("does not give the next account the saved mobile app step", async () => {
  const page = await openPage({
    user: {
      id: "first-user",
      onboardingPath: startedPath(
        ["web"],
        { "content-web": STARTED_AT, search: STARTED_AT },
        ["mobile-app"],
      ),
    },
    hash: "#mobile-app",
  });
  const save = Promise.withResolvers<OnboardingPathDoc>();
  page.onboarding.saveCurrentOnboardingPath.mockClear();
  page.onboarding.saveCurrentOnboardingPath.mockReturnValueOnce(save.promise);
  const finished = page.logic.handleContinueMobileApp();
  await vi.waitFor(() =>
    expect(page.onboarding.saveCurrentOnboardingPath).toHaveBeenCalledTimes(1),
  );
  page.navigate.mockClear();

  page.setUser(NEXT_USER);
  save.resolve(startedPath([]));
  await finished;

  expect(page.onboarding.saveCurrentOnboardingPath).toHaveBeenCalledWith(
    expect.anything(),
    { expectedUserId: "first-user" },
  );
  expect(page.globalState.user).toBe(NEXT_USER);
  expect(page.navigate).not.toHaveBeenCalled();
  await page.logic.cleanup();
});

it("saves a new onboarding path only for the account that misses it", async () => {
  const page = await openPage({ user: { id: "first-user" } });

  await vi.waitFor(() =>
    expect(page.onboarding.saveCurrentOnboardingPath).toHaveBeenCalledWith(
      expect.anything(),
      { expectedUserId: "first-user" },
    ),
  );
  await page.logic.cleanup();
});
