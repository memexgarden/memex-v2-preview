// @vitest-environment happy-dom
import { expect, it, onTestFinished, vi } from "vitest";
import { buildLandingDemoPricingPath } from "@app/common/features/core/utils/demo-mode/landing-demo-routing";
import { AuthStorage } from "@/features/auth/storage/auth-storage";
import {
  authUser,
  createAuthBackground,
} from "@/features/auth/utils/test-auth-background";
import { buildTestUser } from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import { getWebAppInnerBootState } from "./web-app-boot-state";
import {
  completedPath,
  openPage,
  reportsOf,
  settle,
  waitForCall,
} from "./test-fixtures/web-app-inner-page";

const COMPLETE_ONBOARDING = "function.complete-onboarding";
const NOTICE = { kind: "claimed", displayName: "Reader" } as const;
const NOTICE_CONTEXT = "web-app:twitter-claim-dashboard-notice";
const PRICING_CONTEXT = "open pricing from URL";
const ACCOUNT_CHANGED =
  "Your account changed. Check which account is signed in, then try again.";
const pricingSearch = new URL(
  buildLandingDemoPricingPath(),
  "https://memex.example",
).search;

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

it.each([
  { change: "the page has the account of the session", isSame: true },
  { change: "another tab signed in", isSame: false },
])("starts the link with X only when $change", async ({ isSame }) => {
  vi.stubGlobal("location", new URL("https://memex.example/dashboard"));
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const page = await openPage({ search: "?startXLink=request" });
  if (!isSame) page.background.server.authUser = authUser("second");
  await page.logic.initialize();

  await settle();
  expect(page.background.trace.includes("auth.linkOAuthIdentity twitter")).toBe(
    isSame,
  );
  expect(reportsOf(page)).toEqual(
    isSame ? [] : [[ACCOUNT_CHANGED, "web-app:startXLink"]],
  );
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
        page.logic.receiveInputs({
          ...page.initialInputs,
          user: null,
          hasAuthSession: false,
        });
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

it("retries the twitter bot viewer lookup when the page restarts after closing during a lookup", async () => {
  const lookup = "function.resolve-twitter-bot-dashboard-viewer";
  const page = await openPage({
    hasAuthSession: false,
    user: null,
    twitterBotDashboardTid: "memexgarden",
  });
  page.background.server.functionResults[
    "resolve-twitter-bot-dashboard-viewer"
  ] = { status: "not-found", twitterHandle: "memexgarden", isReadOnly: true };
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

  await page.logic.initialize();
  await vi.waitFor(() =>
    expect(page.globalLogic.state.twitterBotDashboardViewer).toMatchObject({
      status: "not-found",
      requestedTid: "memexgarden",
      twitterHandle: "memexgarden",
      isReadOnly: true,
    }),
  );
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
