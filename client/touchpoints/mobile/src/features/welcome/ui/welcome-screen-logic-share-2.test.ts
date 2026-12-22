import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import { MOBILE_CONTENT_SCRIPT_UI_READY_MESSAGE_TYPE } from "@app/common/features/mobile-browser/mobile-browser-bridge";
import type { WelcomeScreenLogicProps } from "./welcome-screen-state";
import {
  emptyShareIntent,
  setupWelcomeScreenTest,
  webViewMessage,
} from "./test-welcome-screen-setup";

const NOW = Date.parse("2026-03-01T10:00:00Z");
const DASHBOARD =
  "http://127.0.0.1:3000/dashboard?mobileApp=1&mobilePlatform=ios&mobileOauthCallbackUrl=memex%3A%2F%2Fauth%2Fcallback";
const KEY = { dataUrl: "memexShareKey" };
const ID = expect.stringMatching(/^mobile-save-url:/);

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
const SAVE_RECEIPT = { ok: true as const, processingRequestId: "proc-1" };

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

describe("WelcomeScreenLogic native share save flow", () => {
  const url = "https://example.com/a";
  const shared = () => setup({ inputs: { searchParams: KEY } });

  it("finishes the share when the queue sent the link", async () => {
    const t = await shared();
    t.sendLink.mockResolvedValue(SAVE_RECEIPT);
    await t.receive(urlShare(url));
    expect(t.logic.state).toMatchObject({
      sharedSavePage: {
        url,
        requestId: ID,
        queued: true,
        processingRequestId: "proc-1",
      },
      nativeShareSavePageLoadingState: "saved",
      childWebViewState: {
        ...childFor(url),
        savedUrl: url,
        savedUrlSource: "native-share",
      },
    });
    expect(t.logic.state.linkSaveQueue.items).toEqual([]);
    const requestId = t.logic.state.sharedSavePage?.requestId;
    expect(t.scriptsFor("sidebar")).toHaveLength(1);
    expect(t.scriptsFor("sidebar")[0]).toContain(
      "MEMEX_MOBILE_SAVE_URL_RESULT",
    );
    expect(t.scriptsFor("sidebar")[0]).toContain(`"requestId":"${requestId}"`);
    expect(t.scriptsFor("sidebar")[0]).toContain('"ok":true');
    expect(t.scriptsFor("child")).toHaveLength(1);
    expect(t.scriptsFor("child")[0]).toContain(
      `__memexMobileSavedUrl = ${JSON.stringify(url)}`,
    );
    // The sidebar learns the result before the child page does.
    expect(t.webViewCalls.map((call) => call.surface)).toEqual([
      "sidebar",
      "child",
    ]);
  });

  it("returns to the dashboard from the save page", async () => {
    const t = await shared();
    t.sendLink.mockResolvedValue(SAVE_RECEIPT);
    await t.receive(urlShare(url));
    t.viewModel().returnToDashboardFromSaveOverlay();
    expect(t.logic.state).toMatchObject({
      currentWebViewUrl: DASHBOARD,
      sharedSavePage: null,
      childWebViewState: null,
      nativeShareSavePageLoadingState: null,
      childRuntimeErrorMessage: null,
      saveUrlRequestFailureState: null,
    });
  });

  it("finishes an Instagram share without a child web view", async () => {
    const t = await shared();
    t.sendLink.mockResolvedValue(SAVE_RECEIPT);
    await t.receive(urlShare("https://www.instagram.com/p/ABC123/"));
    expect(t.logic.state).toMatchObject({
      sharedSavePage: { processingRequestId: "proc-1" },
      nativeShareSavePageLoadingState: "saved",
      childWebViewState: null,
    });
    expect(t.scriptsFor("sidebar")).toHaveLength(1);
    expect(t.scriptsFor("child")).toEqual([]);
  });

  it("keeps a link that failed to send in the queue", async () => {
    const t = await shared();
    t.sendLink.mockRejectedValue(new Error("network down"));
    await t.receive(urlShare(url));
    expect(t.logic.state.linkSaveQueue.items).toEqual([
      { ...queued(url, "failed"), error: "network down" },
    ]);
    expect(t.logic.state.nativeShareSavePageLoadingState).toBe("saved");
    expect(t.capturedErrors()).toEqual([new Error("network down")]);
  });

  it("shows the failure when the link cannot be stored", async () => {
    const t = await shared();
    vi.spyOn(t.app.storage.asyncStorage, "setItem").mockRejectedValue(
      new Error("disk full"),
    );
    await t.receive(urlShare(url));
    expect(t.logic.state).toMatchObject({
      nativeShareSavePageLoadingState: null,
      saveUrlRequestFailureState: {
        requestId: ID,
        url,
        errorMessage: "disk full",
      },
    });
    expect(t.logic.state.linkSaveQueue.items).toEqual([]);
    expect(t.capturedErrors()).toEqual([
      new Error("disk full"),
      new Error("disk full"),
    ]);
  });

  it("retries a share that could not be stored", async () => {
    const t = await shared();
    vi.spyOn(t.app.storage.asyncStorage, "setItem").mockRejectedValueOnce(
      new Error("disk full"),
    );
    await t.receive(urlShare(url));
    expect(t.logic.state.saveUrlRequestFailureState).toMatchObject({ url });
    t.viewModel().retryFailedSaveUrlRequest();
    await settle(t);
    expect(t.logic.state).toMatchObject({
      sharedSavePage: { url, requestId: ID, queued: true },
      nativeShareSavePageLoadingState: "saved",
      saveUrlRequestFailureState: null,
      linkSaveQueue: { items: [queued(url, "sending")] },
    });
    // The share is queued now: another retry has no failure to handle.
    t.viewModel().retryFailedSaveUrlRequest();
    await settle(t);
    expect(t.logic.state.linkSaveQueue.items).toHaveLength(1);
  });

  it("ignores the result of a share that another share replaced", async () => {
    const t = await shared();
    const sends: ((receipt: typeof SAVE_RECEIPT) => void)[] = [];
    t.sendLink.mockImplementation(
      () => new Promise((resolve) => sends.push(resolve)),
    );
    await t.receive(urlShare(url));
    await t.receive(urlShare("https://example.com/b"));
    expect(sends).toHaveLength(1);
    sends[0](SAVE_RECEIPT);
    await settle(t);
    expect(t.logic.state.sharedSavePage).toEqual({
      id: ID,
      url: "https://example.com/b",
      requestId: ID,
      queued: true,
    });
    expect(t.webViewCalls).toEqual([]);
    expect(sends).toHaveLength(2);
    sends[1]({ ok: true, processingRequestId: "proc-2" });
    await settle(t);
    expect(t.logic.state.sharedSavePage?.processingRequestId).toBe("proc-2");
    expect(t.scriptsFor("child")[0]).toContain("https://example.com/b");
  });

  it("stops handling a queued save after cleanup", async () => {
    const t = await shared();
    const stored = t.app.storage.asyncStorage.setItem.bind(
      t.app.storage.asyncStorage,
    );
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    vi.spyOn(t.app.storage.asyncStorage, "setItem").mockImplementation(
      async (key, value) => {
        await gate;
        return stored(key, value);
      },
    );
    await t.receive(urlShare(url));
    expect(t.logic.state.nativeShareSavePageLoadingState).toBe("saving");
    await t.logic.cleanup();
    release();
    await settle(t);
    // The step after the enqueue did not run: the state is not "saved".
    expect(t.logic.state.nativeShareSavePageLoadingState).toBe("saving");
    expect(t.logic.state.sharedSavePage).toEqual({
      id: ID,
      url,
      requestId: ID,
    });
  });

  it("keeps the saved overlay while a share page is open", async () => {
    const t = await shared();
    await t.receive(urlShare(url));
    t.viewModel().handleChildWebViewMessage(
      webViewMessage(url, {
        type: MOBILE_CONTENT_SCRIPT_UI_READY_MESSAGE_TYPE,
      }),
    );
    expect(t.logic.state.childWebViewState?.isRuntimeReady).toBe(true);
    vi.advanceTimersByTime(5000);
    expect(t.logic.state.nativeShareSavePageLoadingState).toBe("saved");
  });
});
