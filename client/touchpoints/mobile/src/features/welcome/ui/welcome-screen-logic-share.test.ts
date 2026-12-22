import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import type { WelcomeScreenLogicProps } from "./welcome-screen-state";
import {
  emptyShareIntent,
  setupWelcomeScreenTest,
} from "./test-welcome-screen-setup";

const NOW = Date.parse("2026-03-01T10:00:00Z");
const DASHBOARD =
  "http://127.0.0.1:3000/dashboard?mobileApp=1&mobilePlatform=ios&mobileOauthCallbackUrl=memex%3A%2F%2Fauth%2Fcallback";
const KEY = { dataUrl: "memexShareKey" };
const ID = expect.stringMatching(/^mobile-save-url:/);
const FRESH_DIMENSIONS = { width: 500, height: 800, scale: 3, fontScale: 1 };

const base64Url = (value: unknown) =>
  btoa(JSON.stringify(value))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
const sessionFor = (userId: string): AuthSessionPayload => ({
  accessToken: [
    base64Url({ alg: "none" }),
    base64Url({ sub: userId, iss: "http://127.0.0.1:54321/api/v1/auth" }),
    "signature",
  ].join("."),
  refreshToken: "refresh",
  expiresAt: NOW / 1000 + 3600,
  tokenType: "bearer",
  providerToken: null,
  providerRefreshToken: null,
});
const childFor = (url: string) => ({
  url,
  openedUrl: url,
  openedWithoutDashboard: false,
  openedAt: NOW,
  reloadKey: 0,
  internalNavigationRecoveryCount: 0,
  navigationState: null,
  error: null,
  isLoading: true,
  isRuntimeReady: false,
});
const queued = (url: string, status: string) => ({
  id: ID,
  url,
  userId: "u1",
  apiUrl: "http://127.0.0.1:54321",
  createdAt: NOW,
  status,
});
const urlShare = (webUrl: string | null, text: string | null = null) => ({
  hasShareIntent: true,
  shareIntent: {
    ...emptyShareIntent,
    webUrl,
    text,
    type: webUrl ? ("weburl" as const) : ("text" as const),
  },
});

type Test = Awaited<ReturnType<typeof setup>>;
const created: { logic: { cleanup: () => Promise<void> } }[] = [];
const settle = async (t: Pick<Test, "flush">) => {
  for (let index = 0; index < 12; index++) await t.flush();
};

/** `user`: a session for this user id, `null` for signed out, `false` for an auth state that is not known yet. */
async function setup(
  options: {
    inputs?: Partial<WelcomeScreenLogicProps>;
    user?: string | null | false;
    initialize?: boolean;
  } = {},
) {
  const t = await setupWelcomeScreenTest({
    initialize: false,
    inputs: options.inputs,
  });
  const { services } = t.app;
  vi.spyOn(services.mobileContentScript, "fetch").mockReturnValue(
    new Promise(() => undefined),
  );
  const sendLink = vi
    .spyOn(services.welcomeCloud, "saveContentEntity")
    .mockReturnValue(new Promise(() => undefined));
  const user = options.user === undefined ? "u1" : options.user;
  if (user !== false) {
    t.app.globalLogic.plugins.auth.setNativeAuthSession(
      user ? sessionFor(user) : null,
    );
  }
  if (options.initialize !== false) await t.logic.initialize();
  await settle(t);
  const result = {
    ...t,
    sendLink,
    /** Gives new inputs to the Logic, as a render of the screen does. */
    receive: async (changes: Partial<WelcomeScreenLogicProps>) => {
      t.logic.receiveInputs(t.nextInputs(changes));
      await settle(t);
    },
    signIn: async (userId: string) => {
      t.app.globalLogic.plugins.auth.setNativeAuthSession(sessionFor(userId));
      await settle(t);
    },
  };
  created.push(result);
  return result;
}

// The first test of a file loads the app modules: a busy machine needs time.
vi.setConfig({ testTimeout: 30_000 });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(async () => {
  await Promise.all(created.splice(0).map((t) => t.logic.cleanup()));
  vi.useRealTimers();
});

describe("WelcomeScreenLogic share startup", () => {
  it("opens the dashboard and shows no share page when nothing is shared", async () => {
    const t = await setup({ initialize: false });
    const initial = { ...t.logic.state };
    expect(initial).toMatchObject({
      currentWebViewUrl: DASHBOARD,
      isMainWebViewLoading: true,
      sharedSavePage: null,
      childWebViewState: null,
      pendingSharedSaveUrl: null,
      nativeShareSavePageLoadingState: null,
    });
    await t.logic.initialize();
    await settle(t);
    expect(t.logic.state).toEqual({
      ...initial,
      loadSidebarVisibilityState: "success",
    });
    expect(t.resetShareIntent).not.toHaveBeenCalled();
    expect(t.viewModel().currentWebViewUrl).toBe(DASHBOARD);
  });

  it("ignores a route value that is neither the share key nor a URL", async () => {
    const t = await setup({ inputs: { searchParams: { dataUrl: "other" } } });
    expect(t.logic.state).toMatchObject({
      currentWebViewUrl: DASHBOARD,
      sharedSavePage: null,
      childWebViewState: null,
    });
  });

  it("waits for the share intent while only the share key is routed", async () => {
    const t = await setup({ inputs: { searchParams: KEY } });
    const initial = { ...t.logic.state };
    expect(initial).toMatchObject({
      currentWebViewUrl: null,
      isMainWebViewLoading: true,
      sharedSavePage: null,
    });
    // A new session would open the dashboard, but the share can still arrive.
    await t.signIn("u2");
    expect(t.logic.state.currentWebViewUrl).toBeNull();
    expect(t.viewModel().currentWebViewUrl).toBeNull();
  });

  it("stops waiting when an intent without a URL or file arrived", async () => {
    const t = await setup({ inputs: { searchParams: KEY } });
    await t.receive({
      hasShareIntent: true,
      shareIntent: { ...emptyShareIntent, text: "only text", type: "text" },
    });
    expect(t.logic.state.currentWebViewUrl).toBeNull();
    expect(t.resetShareIntent).not.toHaveBeenCalled();
    await t.signIn("u2");
    expect(t.logic.state.currentWebViewUrl).toBe(DASHBOARD);
  });

  it.each([
    ["a route URL", { searchParams: { dataUrl: "https://example.com/r" } }, 0],
    [
      "the first URL of a route text",
      { searchParams: { dataUrl: "see https://example.com/r ok" } },
      0,
    ],
    [
      "the first route value of an array",
      { searchParams: { dataUrl: ["https://example.com/r", "x"] } },
      0,
    ],
    ["a shared web URL", urlShare("https://example.com/r"), 1],
    [
      "a URL in shared text",
      urlShare(null, "look https://example.com/r now"),
      1,
    ],
  ])("starts a save for %s at launch", async (_name, inputs, resets) => {
    const t = await setup({ inputs, initialize: false });
    const url = "https://example.com/r";
    const initial = { ...t.logic.state };
    expect(initial).toEqual({
      ...initial,
      currentWebViewUrl: null,
      isMainWebViewLoading: false,
      sharedSavePage: { id: ID, url },
      pendingSharedSaveUrl: url,
      nativeShareSavePageLoadingState: "saving",
      childWebViewState: childFor(url),
    });
    await t.logic.initialize();
    await settle(t);
    expect(t.logic.state).toEqual({
      ...initial,
      loadContentScriptState: "running",
      loadSidebarVisibilityState: "success",
      sharedSavePage: { id: ID, url, requestId: ID, queued: true },
      pendingSharedSaveUrl: null,
      nativeShareSavePageLoadingState: "saved",
      linkSaveQueue: { items: [queued(url, "sending")], error: null },
    });
    expect(t.sendLink).toHaveBeenCalledTimes(1);
    expect(t.sendLink.mock.calls[0][0]).toMatchObject({
      url,
      functionsUrl: "http://127.0.0.1:54321/functions/v1",
      timeoutMs: 30_000,
    });
    expect(t.resetShareIntent).toHaveBeenCalledTimes(resets);
    expect(t.onInitialPresentationReady).toHaveBeenCalledTimes(1);
  });

  it("returns to the dashboard on back from the share URL, and arms that again when the window changes", async () => {
    const url = "https://example.com/r";
    const t = await setup({ inputs: { searchParams: { dataUrl: url } } });
    const mainGoBacks = () =>
      t.webViewCalls.filter(
        (call) => call.surface === "main" && call.method === "goBack",
      ).length;
    // The page has no history, but the app can go back to the dashboard.
    t.viewModel().handleChildNavigationStateChange({
      url,
      title: "",
      loading: false,
      canGoBack: false,
      canGoForward: false,
      lockIdentifier: 0,
      navigationType: "other",
    });
    expect(t.scriptsFor("child").at(-1)).toContain('"canGoBack":true');
    t.viewModel().returnToDashboardFromSaveOverlay();
    t.goBack();
    expect(mainGoBacks()).toBe(1);
    // The launch inputs still hold the share, so a resize arms it again:
    // the app handles back itself.
    await t.receive({ windowDimensions: FRESH_DIMENSIONS });
    t.goBack();
    expect(mainGoBacks()).toBe(1);
  });

  it("skips the page tools and loads the dashboard for an Instagram post", async () => {
    const url = "https://www.instagram.com/p/ABC123/";
    const t = await setup({ inputs: urlShare(url), initialize: false });
    const initial = { ...t.logic.state };
    expect(initial).toMatchObject({
      currentWebViewUrl: DASHBOARD,
      sharedSavePage: { id: ID, url },
      pendingSharedSaveUrl: url,
      nativeShareSavePageLoadingState: "saving",
      childWebViewState: null,
    });
    await t.logic.initialize();
    await settle(t);
    expect(t.logic.state).toEqual({
      ...initial,
      loadSidebarVisibilityState: "success",
      sharedSavePage: { id: ID, url, requestId: ID, queued: true },
      pendingSharedSaveUrl: null,
      nativeShareSavePageLoadingState: "saved",
      linkSaveQueue: { items: [queued(url, "sending")], error: null },
    });
    expect(t.resetShareIntent).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["no share key", { searchParams: {} }, DASHBOARD],
    ["the share key without a route type", { searchParams: KEY }, null],
    [
      "the media route type",
      { searchParams: KEY, currentAppUrl: "memex://x#media" },
      DASHBOARD,
    ],
    [
      "the file route type",
      { searchParams: KEY, currentAppUrl: "memex://x#file" },
      DASHBOARD,
    ],
  ])("starts a shared file with %s", async (_name, extra, dashboard) => {
    const file = {
      path: "file:///a.png",
      mimeType: "image/png",
      fileName: "a.png",
      size: 1,
      width: null,
      height: null,
      duration: null,
    };
    const t = await setup({
      inputs: {
        hasShareIntent: true,
        shareIntent: { ...emptyShareIntent, files: [file], type: "media" },
        ...extra,
      },
      initialize: false,
    });
    expect(t.logic.state).toMatchObject({
      currentWebViewUrl: dashboard,
      sharedSavePage: null,
      pendingSharedSaveUrl: null,
      childWebViewState: null,
    });
  });

  it("handles a key share only once the screen is ready", async () => {
    const t = await setup({
      inputs: {
        isReady: false,
        searchParams: KEY,
        ...urlShare("https://example.com/a"),
      },
    });
    // The page tools start loading, but the share itself waits.
    expect(t.logic.state).toMatchObject({
      loadContentScriptState: "running",
      sharedSavePage: null,
      childWebViewState: null,
    });
    expect(t.resetShareIntent).not.toHaveBeenCalled();
    await t.receive({ isReady: true });
    expect(t.logic.state).toMatchObject({
      sharedSavePage: { url: "https://example.com/a", queued: true },
      childWebViewState: childFor("https://example.com/a"),
    });
    expect(t.resetShareIntent).toHaveBeenCalledTimes(1);
  });

  it("does not start the page tools for a key share of an Instagram post", async () => {
    const t = await setup({
      inputs: {
        isReady: false,
        searchParams: KEY,
        ...urlShare("https://www.instagram.com/p/A/"),
      },
    });
    expect(t.logic.state.loadContentScriptState).toBe("pristine");
  });
});

describe("WelcomeScreenLogic share intent handling", () => {
  const url = "https://example.com/a";

  it("opens a shared URL in the child web view and queues the save", async () => {
    const t = await setup({ inputs: { searchParams: KEY } });
    const initial = { ...t.logic.state };
    expect(t.resetShareIntent).not.toHaveBeenCalled();
    await t.receive(urlShare(url));
    expect(t.logic.state).toEqual({
      ...initial,
      loadContentScriptState: "running",
      sharedSavePage: { id: ID, url, requestId: ID, queued: true },
      nativeShareSavePageLoadingState: "saved",
      childWebViewState: childFor(url),
      linkSaveQueue: { items: [queued(url, "sending")], error: null },
    });
    expect(t.resetShareIntent).toHaveBeenCalledTimes(1);
    expect(t.sendLink).toHaveBeenCalledTimes(1);
  });

  it("ignores a repeat of the same share until the intent was cleared", async () => {
    const t = await setup({ inputs: { searchParams: KEY } });
    await t.receive(urlShare(url));
    const handled = { ...t.logic.state };
    await t.receive({
      shareIntent: { ...emptyShareIntent, webUrl: url, type: "weburl" },
    });
    expect(t.logic.state).toEqual(handled);
    expect(t.resetShareIntent).toHaveBeenCalledTimes(1);
    await t.receive({ hasShareIntent: false, shareIntent: emptyShareIntent });
    expect(t.resetShareIntent).toHaveBeenCalledTimes(1);
    await t.receive(urlShare(url));
    expect(t.resetShareIntent).toHaveBeenCalledTimes(2);
    // The share page of the same URL stays, and no second save starts.
    expect(t.logic.state.sharedSavePage).toEqual(handled.sharedSavePage);
    expect(t.logic.state.nativeShareSavePageLoadingState).toBe("saving");
    expect(t.logic.state.linkSaveQueue.items).toHaveLength(1);
  });

  it("starts a new share page for another URL and queues both saves", async () => {
    const t = await setup({ inputs: { searchParams: KEY } });
    await t.receive(urlShare(url));
    const first = t.logic.state.sharedSavePage;
    await t.receive(urlShare("https://example.com/b"));
    expect(t.logic.state.sharedSavePage).toEqual({
      id: ID,
      url: "https://example.com/b",
      requestId: ID,
      queued: true,
    });
    expect(t.logic.state.sharedSavePage?.id).not.toBe(first?.id);
    expect(t.logic.state.childWebViewState).toEqual(
      childFor("https://example.com/b"),
    );
    expect(t.logic.state.linkSaveQueue.items).toEqual([
      queued(url, "sending"),
      queued("https://example.com/b", "pending"),
    ]);
  });

  it("does nothing for shared text without a URL", async () => {
    const t = await setup({ inputs: { searchParams: KEY } });
    const initial = { ...t.logic.state };
    await t.receive({
      hasShareIntent: true,
      shareIntent: { ...emptyShareIntent, text: "no link", type: "text" },
    });
    expect(t.logic.state).toEqual(initial);
    expect(t.resetShareIntent).not.toHaveBeenCalled();
  });

  it("opens each route URL once", async () => {
    const t = await setup();
    await t.receive({ searchParams: { dataUrl: url } });
    expect(t.logic.state.sharedSavePage).toMatchObject({ url });
    t.viewModel().returnToDashboardFromSaveOverlay();
    expect(t.logic.state.sharedSavePage).toBeNull();
    await t.receive({
      searchParams: { dataUrl: url },
      windowDimensions: FRESH_DIMENSIONS,
    });
    expect(t.logic.state.sharedSavePage).toBeNull();
    await t.receive({ searchParams: { dataUrl: "no link in here" } });
    expect(t.logic.state.sharedSavePage).toBeNull();
    await t.receive({ searchParams: { dataUrl: "https://example.com/n" } });
    expect(t.logic.state.sharedSavePage).toMatchObject({
      url: "https://example.com/n",
    });
    expect(t.resetShareIntent).not.toHaveBeenCalled();
  });

  it("opens the dashboard first for an Instagram post", async () => {
    const igUrl = "https://www.instagram.com/p/ABC123/";
    const t = await setup({ inputs: { searchParams: KEY } });
    await t.receive(urlShare(igUrl));
    expect(t.logic.state).toMatchObject({
      currentWebViewUrl: DASHBOARD,
      sharedSavePage: { url: igUrl, queued: true },
      nativeShareSavePageLoadingState: "saved",
      childWebViewState: null,
    });
    expect(t.logic.state.linkSaveQueue.items).toEqual([
      queued(igUrl, "sending"),
    ]);
  });

  it("keeps the share pending while the auth state is not known", async () => {
    const t = await setup({ inputs: urlShare(url), user: false });
    expect(t.logic.state).toMatchObject({
      pendingSharedSaveUrl: url,
      nativeShareSavePageLoadingState: "saving",
      authWebViewState: null,
    });
    expect(t.logic.state.linkSaveQueue.items).toEqual([]);
    await t.signIn("u1");
    expect(t.logic.state).toMatchObject({
      pendingSharedSaveUrl: null,
      sharedSavePage: { url, queued: true },
    });
    expect(t.sendLink).toHaveBeenCalledTimes(1);
  });

  it("opens the sign-in view for a share without a session, then saves it after sign-in", async () => {
    const t = await setup({
      inputs: { searchParams: { dataUrl: url } },
      user: null,
    });
    expect(t.logic.state).toMatchObject({
      pendingSharedSaveUrl: url,
      nativeShareSavePageLoadingState: null,
      authWebViewState: {
        url: expect.stringContaining("/auth?"),
        openerSurface: "child",
        reason: "native-share-save-missing-shell-session",
      },
    });
    await t.signIn("u1");
    expect(t.logic.state).toMatchObject({
      pendingSharedSaveUrl: null,
      nativeShareSavePageLoadingState: "saved",
      sharedSavePage: { url, queued: true },
    });
    expect(t.sendLink).toHaveBeenCalledTimes(1);
  });
});
