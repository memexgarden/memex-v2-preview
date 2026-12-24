// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { buildLandingDemoPricingPath } from "@app/common/features/core/utils/demo-mode/landing-demo-routing";
import { createInitialOnboardingPath } from "@app/common/features/core/utils/onboarding/onboarding-path";
import { AuthStorage } from "@/features/auth/storage/auth-storage";
import {
  authUser,
  createAuthBackground,
} from "@/features/auth/utils/test-auth-background";
import type { CoreBackgroundModules } from "@/features/core/live/background-worker/types";
import { setupLogicTest } from "@/features/core/tests/full-application";
import {
  buildTestUser,
  setupGlobalUILogicTest,
} from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import {
  OnboardingBackgroundLogic,
  type Deps as OnboardingDeps,
} from "@/features/onboarding/logic/onboarding-background-logic";
import {
  WebAppInnerLogic,
  type WebAppInnerLogicInputs,
} from "./web-app-inner-logic";

const COMPLETE_ONBOARDING = "function.complete-onboarding";
const NOTICE = { kind: "claimed", displayName: "Reader" } as const;
const NOTICE_CONTEXT = "web-app:twitter-claim-dashboard-notice";
const PRICING_CONTEXT = "open pricing from URL";
const completedPath = {
  ...createInitialOnboardingPath(),
  status: "completed" as const,
};
const pricingSearch = new URL(
  buildLandingDemoPricingPath(),
  "https://memex.example",
).search;

/** The real web app, global, auth and onboarding Logic; the fakes are outside services. */
async function openPage(
  inputs: Partial<WebAppInnerLogicInputs> = {},
  prepare?: (background: ReturnType<typeof createAuthBackground>) => unknown,
) {
  const user = buildTestUser({
    onboardingPath: createInitialOnboardingPath(),
  });
  const background = createAuthBackground({
    signedInAs: authUser(user.id),
    users: [user],
  });
  background.server.functionResults["complete-onboarding"] = {
    path: completedPath,
  };
  // The app reads the account, and so caches it, before this page starts.
  await background.logic.getCurrentUser();
  await prepare?.(background);
  const onboarding = new OnboardingBackgroundLogic({
    ...background.deps,
    skipExtensionSetup: true,
    updateCachedCurrentUserOnboardingPath: (
      ...args: Parameters<
        OnboardingDeps["updateCachedCurrentUserOnboardingPath"]
      >
    ) => background.logic.updateCachedCurrentUserOnboardingPath(...args),
  } as unknown as OnboardingDeps);
  const { globalLogic, services, bgModules, capturedErrors } =
    await setupGlobalUILogicTest({
      initialUser: user,
      modules: {
        auth: background.logic,
        onboarding,
        errorHandling: { events: new EventEmitter(), remoteInterface: {} },
      } as unknown as CoreBackgroundModules,
    });
  const initialInputs: WebAppInnerLogicInputs = {
    auth: bgModules.auth,
    bgModules,
    globalLogic,
    hasAuthSession: true,
    loadState: "success",
    user: globalLogic.state.user,
    pathname: "/dashboard",
    search: "",
    twitterBotDashboardTid: null,
    twitterBotDashboardViewer: globalLogic.state.twitterBotDashboardViewer,
    navigate: () => {},
    renderBeforeLoad: false,
    ...inputs,
  };
  const { logic } = await setupLogicTest(
    { skipInitialization: true },
    () => new WebAppInnerLogic({ initialInputs }),
  );
  return {
    logic,
    initialInputs,
    background,
    globalLogic,
    services,
    capturedErrors,
  };
}

const waitForCall = (trace: string[], name: string) =>
  vi.waitFor(() =>
    expect(trace.some((entry) => entry.startsWith(name))).toBe(true),
  );
/** Gives work that still runs after the page closes the time to finish. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
const reportsOf = (page: Awaited<ReturnType<typeof openPage>>) =>
  page.capturedErrors.map((event) =>
    event.type === "captureError"
      ? [(event.error as Error).message, event.options?.context]
      : event,
  );

it("completes the onboarding of the account, then opens the plans", async () => {
  const page = await openPage({ search: pricingSearch });
  await page.logic.initialize();

  await vi.waitFor(() =>
    expect(page.logic.state.openPricingState).toBe("success"),
  );
  expect(page.globalLogic.state.user?.onboardingPath).toEqual(completedPath);
  expect(page.background.cachedUser()?.onboardingPath).toEqual(completedPath);
  expect(page.globalLogic.fullScreenOverlayStore.getSnapshot()).toMatchObject({
    type: "add-credits",
  });
  expect(page.capturedErrors).toEqual([]);
});

it("reports a failed onboarding completion one time after the page closes", async () => {
  const page = await openPage({ search: pricingSearch });
  page.background.failures.set(COMPLETE_ONBOARDING, new Error("server down"));
  const release = page.background.hold(COMPLETE_ONBOARDING);
  await page.logic.initialize();
  await waitForCall(page.background.trace, COMPLETE_ONBOARDING);
  await page.logic.cleanup();
  release();

  await vi.waitFor(() =>
    expect(reportsOf(page)).toEqual([["server down", PRICING_CONTEXT]]),
  );
  await settle();
  expect(reportsOf(page)).toHaveLength(1);
  expect(page.globalLogic.fullScreenOverlayStore.getSnapshot()).toBeNull();
});

it("keeps the completed onboarding but opens no plans after the page closes", async () => {
  const page = await openPage({ search: pricingSearch });
  const release = page.background.hold(COMPLETE_ONBOARDING);
  await page.logic.initialize();
  await waitForCall(page.background.trace, COMPLETE_ONBOARDING);
  await page.logic.cleanup();
  release();

  await vi.waitFor(() =>
    expect(page.background.cachedUser()?.onboardingPath).toEqual(completedPath),
  );
  await settle();
  expect(page.globalLogic.fullScreenOverlayStore.getSnapshot()).toBeNull();
  expect(page.capturedErrors).toEqual([]);
});

it("shows and reports a failed purchase", async () => {
  const page = await openPage({ search: pricingSearch });
  page.services.upgradeFlow = {
    hasNativePurchases: () => true,
    requestUpgradeFlow: async () => {
      throw new Error("store closed");
    },
  };
  await page.logic.initialize();

  await vi.waitFor(() =>
    expect(page.logic.state.openPricingState).toBe("error"),
  );
  expect(page.logic.state.openPricingError).toBe("store closed");
  expect(reportsOf(page)).toEqual([["store closed", PRICING_CONTEXT]]);
});

it("shows a stored claim notice one time", async () => {
  const page = await openPage({}, ({ logic }) =>
    logic.storeTwitterClaimDashboardNotice(NOTICE),
  );
  await page.logic.initialize();

  await vi.waitFor(() =>
    expect(page.globalLogic.state.twitterClaimDashboardNotice).toEqual(NOTICE),
  );
  await expect(
    page.background.logic.consumeTwitterClaimDashboardNotice(),
  ).resolves.toBeNull();
  expect(page.logic.state.twitterClaimNoticeError).toBe(false);
  expect(page.capturedErrors).toEqual([]);
});

function setSessionStorage(
  { deps }: ReturnType<typeof createAuthBackground>,
  onRead: () => void,
) {
  const values = new Map<string, string>();
  deps.storage.auth = new AuthStorage({
    localStorage: null,
    sessionStorage: {
      getItem: (key) => {
        onRead();
        return values.get(key) ?? null;
      },
      setItem: (key, value) => void values.set(key, value),
      removeItem: (key) => void values.delete(key),
    },
  });
}

it.each([
  { page: "open", closes: false },
  { page: "closed", closes: true },
])(
  "reports a claim notice that the browser cannot read one time on an $page page",
  async ({ closes }) => {
    const page = await openPage();
    setSessionStorage(page.background, () => {
      if (closes) void page.logic.cleanup();
      throw new Error("storage blocked");
    });
    // A page that closes during its start rejects the start.
    await Promise.allSettled([page.logic.initialize()]);

    await vi.waitFor(() =>
      expect(reportsOf(page)).toEqual([["storage blocked", NOTICE_CONTEXT]]),
    );
    await settle();
    expect(reportsOf(page)).toHaveLength(1);
    expect(page.logic.state.twitterClaimNoticeError).toBe(!closes);
  },
);

it.each([
  { change: "the same account loads again", isSameAccount: true },
  { change: "another account signs in", isSameAccount: false },
])(
  "keeps a claim notice for its account when $change during the read",
  async ({ isSameAccount }) => {
    const page = await openPage();
    const { initialInputs, logic } = page;
    const user = isSameAccount
      ? { ...initialInputs.user! }
      : buildTestUser({ id: crypto.randomUUID() });
    let reads = 0;
    setSessionStorage(page.background, () => {
      reads += 1;
      if (reads > 1) return;
      queueMicrotask(() => logic.receiveInputs({ ...initialInputs, user }));
    });
    await page.background.logic.storeTwitterClaimDashboardNotice(NOTICE);
    await logic.initialize();
    // The same account waits for the first read. Another account starts its own.
    await vi.waitFor(() => expect(reads).toBe(isSameAccount ? 1 : 2));
    await settle();

    expect(page.globalLogic.state.twitterClaimDashboardNotice ?? null).toEqual(
      isSameAccount ? NOTICE : null,
    );
    expect(page.capturedErrors).toEqual([]);
  },
);

it("shows no claim notice that arrives after the page closes", async () => {
  const page = await openPage();
  const onRead = vi.fn(() => void page.logic.cleanup());
  setSessionStorage(page.background, onRead);
  await page.background.logic.storeTwitterClaimDashboardNotice(NOTICE);
  await Promise.allSettled([page.logic.initialize()]);
  await vi.waitFor(() => expect(onRead).toHaveBeenCalledOnce());
  await settle();

  expect(page.globalLogic.state.twitterClaimDashboardNotice ?? null).toBeNull();
  expect(page.capturedErrors).toEqual([]);
});

it.each([
  { outcome: "succeeds", error: null },
  { outcome: "fails", error: new Error("server down") },
])(
  "keeps the viewer when a lookup $outcome after the page closes",
  async ({ error }) => {
    const lookup = "function.resolve-twitter-bot-dashboard-viewer";
    const page = await openPage({
      hasAuthSession: false,
      user: null,
      twitterBotDashboardTid: "memexgarden",
    });
    page.background.server.functionResults[
      "resolve-twitter-bot-dashboard-viewer"
    ] = { status: "not-found", twitterHandle: "memexgarden", isReadOnly: true };
    if (error) page.background.failures.set(lookup, error);
    const release = page.background.hold(lookup);
    await page.logic.initialize();
    await waitForCall(page.background.trace, lookup);
    await page.logic.cleanup();
    release();
    await settle();

    expect(page.globalLogic.state.twitterBotDashboardViewer).toMatchObject({
      status: "loading",
      requestedTid: "memexgarden",
    });
  },
);
