// @vitest-environment happy-dom
import { expect, it, onTestFinished, vi } from "vitest";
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
import { getWebAppInnerBootState } from "./web-app-boot-state";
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
    hasAccountLeft: false,
    ...inputs,
  };
  const { logic } = await setupLogicTest(
    { skipInitialization: true },
    () => new WebAppInnerLogic({ initialInputs }),
  );
  /** What the page gives the Logic after the account signs out. */
  const signOut = () =>
    logic.receiveInputs({
      ...initialInputs,
      user: null,
      hasAuthSession: false,
    });
  return {
    logic,
    initialInputs,
    background,
    globalLogic,
    services,
    capturedErrors,
    signOut,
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

it.each([
  { change: "signs out", signsInAgain: false },
  { change: "signs out and in again", signsInAgain: true },
])(
  "shows a claim notice only to its signed-in account when it $change during the read",
  async ({ signsInAgain }) => {
    const page = await openPage();
    let reads = 0;
    setSessionStorage(page.background, () => {
      reads += 1;
      if (reads > 1) return;
      queueMicrotask(() => {
        page.signOut();
        if (signsInAgain) page.logic.receiveInputs(page.initialInputs);
      });
    });
    await page.background.logic.storeTwitterClaimDashboardNotice(NOTICE);
    await page.logic.initialize();
    await settle();

    expect(page.globalLogic.state.twitterClaimDashboardNotice ?? null).toEqual(
      signsInAgain ? NOTICE : null,
    );
    expect(page.logic.state.twitterClaimNoticeError).toBe(false);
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

const RELAY_SEARCH = "?mode=auth&requestId=request-1";
const REFRESH = "auth.refreshIdToken";

/** The page that opened this popup, and the native app around the page. */
function watchWindow() {
  const opener = { postMessage: vi.fn() };
  const close = vi.spyOn(window, "close").mockReturnValue();
  vi.stubGlobal("opener", opener);
  const app = { postMessage: vi.fn() };
  vi.stubGlobal("ReactNativeWebView", app);
  vi.stubGlobal("__memexHostEnvironment", {
    presentation: "touch",
    deviceType: "phone",
    capabilities: {
      nativeShell: true,
      nativeOAuth: true,
      nativePurchases: true,
      nativeRestorePurchases: true,
      nativeShare: true,
      nativeBrowser: true,
    },
  });
  onTestFinished(() => {
    vi.unstubAllGlobals();
    close.mockRestore();
  });
  const sessions = () =>
    app.postMessage.mock.calls
      .map(([message]) => JSON.parse(message as string))
      .filter(({ session }) => session)
      .map(({ session }) => session.accessToken);
  return { opener, close, sessions };
}

it("sends the session to the opener, then closes the popup", async () => {
  const { opener, close } = watchWindow();
  const page = await openPage({ pathname: "/auth", search: RELAY_SEARCH });
  await page.logic.initialize();

  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce(), 3_000);
  expect(opener.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({ requestId: "request-1" }),
    window.location.origin,
  );
});

it("gives no session to the opener or the native app after a sign-out", async () => {
  const { opener, close, sessions } = watchWindow();
  const page = await openPage({ pathname: "/auth", search: RELAY_SEARCH });
  const release = page.background.hold(REFRESH);
  await page.logic.initialize();
  await waitForCall(page.background.trace, REFRESH);
  page.signOut();
  release();
  await settle();

  expect(opener.postMessage).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  expect(sessions()).toEqual([]);
});

it.each([
  ["the account that asked", true],
  ["another account", false],
])("handles an X link that %s started", async (_name, isSameAccount) => {
  const replace = vi
    .spyOn(window.location, "replace")
    .mockImplementation(() => {});
  onTestFinished(() => replace.mockRestore());
  const accountId = isSameAccount ? buildTestUser().id : "other-account";
  const page = await openPage({
    search: `?startXLink=request-1&xLinkAccount=${accountId}`,
  });
  await page.logic.initialize();
  await settle();

  const links = page.background.trace.filter((entry) =>
    entry.startsWith("auth.linkOAuthIdentity"),
  );
  expect(links).toHaveLength(isSameAccount ? 1 : 0);
  // The return page gives the settings page the session, which it refuses.
  expect(replace.mock.calls).toEqual(
    isSameAccount
      ? []
      : [[`${window.location.origin}/dashboard?mode=auth&requestId=request-1`]],
  );
});

it("reports a session that the opener cannot get", async () => {
  watchWindow();
  const page = await openPage({ pathname: "/auth", search: RELAY_SEARCH });
  page.background.failures.set(REFRESH, new Error("server down"));
  await page.logic.initialize();

  await vi.waitFor(() =>
    expect(reportsOf(page)).toContainEqual([
      "server down",
      "web-app:relayAuthSession",
    ]),
  );
});

it("gives the native app the session of the account", async () => {
  const { sessions } = watchWindow();
  const page = await openPage();
  await page.logic.initialize();

  await vi.waitFor(() => expect(sessions()).toEqual(["access"]));
});

it("reads a missing profile again after a failed read", async () => {
  const page = await openPage({ user: null });
  page.globalLogic.clearWebsiteAuthentication();
  page.background.failures.set("user.profile", new Error("offline"));
  await page.logic.initialize();
  await vi.waitFor(() =>
    expect(page.background.trace).toContain("user.profile user-1"),
  );
  await settle();
  page.background.failures.delete("user.profile");

  await vi.waitFor(
    () => expect(page.globalLogic.state.user?.id).toBe("user-1"),
    3_000,
  );
  expect(page.background.trace).not.toContain("auth.signOut");
});

it("signs out an account whose profile stays missing", async () => {
  const report = vi.spyOn(console, "error").mockReturnValue();
  onTestFinished(() => report.mockRestore());
  const page = await openPage({ user: null });
  page.background.users.clear();
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  await page.logic.initialize();
  await vi.advanceTimersByTimeAsync(120_000);

  expect(page.background.trace).toContain("auth.signOut");
  expect(page.globalLogic.state.hasAuthSession).toBe(false);
  expect(report).toHaveBeenCalledWith(
    expect.stringContaining("no user profile after recovery attempts"),
  );
});

it("stops the wait for a missing profile when the page closes", async () => {
  const page = await openPage({ user: null });
  page.background.users.clear();
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  await page.logic.initialize();
  await vi.advanceTimersByTimeAsync(1_000);
  await page.logic.cleanup();
  await vi.advanceTimersByTimeAsync(120_000);

  expect(page.background.trace).not.toContain("auth.signOut");
});

it.each([
  ["/dashboard/ask", "?agentSessionId=thread-1", "/auth"],
  ["/read", "?url=https%3A%2F%2Fexample.com", "/auth"],
  [
    "/auth/extension-pairing",
    "?nonce=1",
    "/auth?next=%2Fauth%2Fextension-pairing%3Fnonce%3D1",
  ],
])(
  "sends a person who signs out on %s to the sign-in page",
  async (pathname, search, authPath) => {
    const { initialInputs, logic } = await openPage({
      pathname,
      search,
      user: null,
      hasAuthSession: false,
      hasAccountLeft: true,
    });

    expect(getWebAppInnerBootState(initialInputs, logic.state)).toMatchObject({
      redirectToAuth: true,
      authPath,
    });
  },
);
