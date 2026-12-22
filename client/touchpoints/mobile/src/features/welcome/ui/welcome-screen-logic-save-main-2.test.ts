import type {
  ShouldStartLoadRequest,
  WebViewNavigationEvent,
  WebViewOpenWindowEvent,
} from "react-native-webview/lib/WebViewTypes";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import {
  MOBILE_SAVE_URL_REQUEST_MESSAGE_TYPE,
  MOBILE_SAVE_URL_RESULT_MESSAGE_TYPE,
  MOBILE_WEBVIEW_READY_MESSAGE_TYPE,
} from "@app/common/features/mobile-browser/mobile-browser-bridge";
import {
  emptyShareIntent,
  setupWelcomeScreenTest,
  webViewMessage,
} from "./welcome-screen-test-setup";

const API_ORIGIN = "http://127.0.0.1:54321";
const ORIGIN = "http://127.0.0.1:3000";
const ARTICLE_URL = "https://example.com/article";

const base64Url = (value: object) =>
  btoa(JSON.stringify(value))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

const makeSession = (
  userId: string,
  overrides: Partial<AuthSessionPayload> = {},
): AuthSessionPayload => ({
  accessToken: `${base64Url({ alg: "HS256" })}.${base64Url({ sub: userId, iss: `${API_ORIGIN}/api/v1/auth` })}.sig`,
  refreshToken: `refresh-${userId}`,
  expiresAt: Math.floor(Date.now() / 1000) + 3600,
  tokenType: "bearer",
  providerToken: null,
  providerRefreshToken: null,
  ...overrides,
});

type Setup = Awaited<ReturnType<typeof setupWelcomeScreenTest>>;

/** With `share`, the app starts from a shared link, as the share sheet does. */
const setup = async (options: { share?: boolean } = {}): Promise<Setup> => {
  const t = await setupWelcomeScreenTest({
    inputs: options.share
      ? {
          hasShareIntent: true,
          shareIntent: { ...emptyShareIntent, webUrl: ARTICLE_URL },
        }
      : {},
  });
  await t.flush();
  return t;
};

const settle = async (t: Setup) => {
  for (let index = 0; index < 20; index++) await t.flush();
};

const signIn = async (t: Setup, session: AuthSessionPayload | null) => {
  t.app.globalLogic.plugins.auth.setNativeAuthSession(session);
  await t.flush();
};

const receipt = { ok: true as const, processingRequestId: "proc-1" };

/** The cloud save answers never (or with `result`), so a save stays in flight. */
const mockCloudSave = (t: Setup, result?: typeof receipt) =>
  vi
    .spyOn(t.app.services.welcomeCloud, "saveContentEntity")
    .mockImplementation(() =>
      result ? Promise.resolve(result) : new Promise<never>(() => undefined),
    );

const openChildPage = (t: Setup) =>
  t.viewModel().handleOpenWindow({
    nativeEvent: { targetUrl: ARTICLE_URL },
  } as unknown as WebViewOpenWindowEvent);

/** What the sidebar view sends when the user saves the page in the child view. */
const sendSidebarSave = (t: Setup, requestId: string) => {
  const sidebarUrl = t.viewModel().sidebarViewUrl;
  t.viewModel().handleSidebarWebViewLoadStart({
    nativeEvent: { url: sidebarUrl },
  } as unknown as WebViewNavigationEvent);
  t.viewModel().handleSidebarWebViewMessage(
    webViewMessage(sidebarUrl, {
      type: MOBILE_SAVE_URL_REQUEST_MESSAGE_TYPE,
      requestId,
      url: ARTICLE_URL,
    }),
  );
};

/** A Memex page that is not the dashboard opens in the main view. */
const openViewerInMainView = (t: Setup) =>
  t.viewModel().handleChildShouldStartLoad({
    url: `${ORIGIN}/viewer?id=1`,
    isTopFrame: true,
  } as unknown as ShouldStartLoadRequest);

const markMainLoaded = async (t: Setup) => {
  t.viewModel().handleWebViewMessage(
    webViewMessage(t.logic.state.currentWebViewUrl ?? "", {
      type: MOBILE_WEBVIEW_READY_MESSAGE_TYPE,
      surface: "dashboard",
    }),
  );
  await t.flush();
};

describe("WelcomeScreenLogic saved pages, queue and dashboard return", () => {
  let t: Setup;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(async () => {
    await t.logic.cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe("saved page context", () => {
    const refreshAuthSession = (t: Setup) =>
      vi.spyOn(t.app.services.nativeOAuth, "refreshAuthSession");

    it("requires a session", async () => {
      t = await setup();
      await expect(t.logic.operations.getSavedPageContext()).rejects.toThrow(
        "Sign in to edit your saved link.",
      );
    });

    it("returns the backend settings with a fresh session and does not refresh it", async () => {
      t = await setup();
      const refresh = refreshAuthSession(t);
      const session = makeSession("user-1");
      await signIn(t, session);

      await expect(t.logic.operations.getSavedPageContext()).resolves.toEqual({
        authSession: session,
        userId: "user-1",
        apiUrl: API_ORIGIN,
        functionsUrl: `${API_ORIGIN}/functions/v1`,
        publishableKey: "",
      });
      expect(refresh).not.toHaveBeenCalled();
    });

    it("refreshes a session that expires soon and stores the new one", async () => {
      t = await setup();
      const expiring = makeSession("user-1", {
        expiresAt: Math.floor(Date.now() / 1000) + 30,
      });
      const refreshed = makeSession("user-1", { refreshToken: "renewed" });
      const refresh = refreshAuthSession(t).mockResolvedValue(refreshed);
      await signIn(t, expiring);

      const context = await t.logic.operations.getSavedPageContext();

      expect(refresh).toHaveBeenCalledWith(expiring);
      expect(context.authSession).toEqual(refreshed);
      expect(t.app.globalLogic.plugins.auth.state.currentAuthSession).toEqual(
        refreshed,
      );
    });

    it("rejects a refresh that returns another account and keeps the session", async () => {
      t = await setup();
      const expiring = makeSession("user-1", {
        expiresAt: Math.floor(Date.now() / 1000) + 30,
      });
      refreshAuthSession(t).mockResolvedValue(makeSession("user-2"));
      await signIn(t, expiring);

      await expect(t.logic.operations.getSavedPageContext()).rejects.toThrow(
        "Your sign-in changed. Try the action again.",
      );
      expect(t.app.globalLogic.plugins.auth.state.currentAuthSession).toEqual(
        expiring,
      );
    });

    it("uses the session that replaced the old one during the refresh", async () => {
      t = await setup();
      const expiring = makeSession("user-1", {
        expiresAt: Math.floor(Date.now() / 1000) + 30,
      });
      const replacement = makeSession("user-1", {
        refreshToken: "replacement",
      });
      refreshAuthSession(t).mockImplementation(async () => {
        t.app.globalLogic.plugins.auth.setNativeAuthSession(replacement);
        return makeSession("user-1", { refreshToken: "late" });
      });
      await signIn(t, expiring);

      const context = await t.logic.operations.getSavedPageContext();

      expect(context.authSession).toEqual(replacement);
      expect(t.app.globalLogic.plugins.auth.state.currentAuthSession).toEqual(
        replacement,
      );
    });
  });

  describe("link save queue", () => {
    it("shows queue items, retries a failed item and refreshes the dashboard once the main view is ready", async () => {
      t = await setup();
      const cloudSave = vi
        .spyOn(t.app.services.welcomeCloud, "saveContentEntity")
        .mockRejectedValueOnce(new Error("Server down"));
      await signIn(t, makeSession("user-1"));
      await t.app.background.linkSaveQueue.enqueue({
        id: "q1",
        url: ARTICLE_URL,
      });
      await settle(t);

      expect(t.logic.state.linkSaveQueue).toEqual({
        error: null,
        items: [
          expect.objectContaining({
            id: "q1",
            url: ARTICLE_URL,
            status: "failed",
            error: "Server down",
          }),
        ],
      });

      cloudSave.mockResolvedValue(receipt);
      const stateBeforeRetry = { ...t.logic.state };
      await t.logic.operations.retryQueuedSave("q1");
      await settle(t);

      expect(cloudSave).toHaveBeenCalledTimes(2);
      // The main view has not loaded yet: the refresh waits for it.
      expect(t.logic.state).toEqual({
        ...stateBeforeRetry,
        linkSaveQueue: { error: null, items: [] },
      });
      expect(t.webViewCalls).toEqual([]);

      await markMainLoaded(t);

      expect(t.webViewCalls).toEqual([
        { surface: "main", method: "reload", args: [] },
      ]);
      expect(t.logic.state.isWebViewLoaded).toBe(false);
      expect(t.logic.state.isMainWebViewLoading).toBe(true);

      // The refresh was one-shot: the next ready message does not reload.
      await markMainLoaded(t);
      expect(t.webViewCalls).toHaveLength(1);
      expect(t.logic.state.isWebViewLoaded).toBe(true);
    });

    it("reloads a loaded dashboard right after a queued save was sent", async () => {
      t = await setup();
      mockCloudSave(t, receipt);
      await signIn(t, makeSession("user-1"));
      await markMainLoaded(t);
      t.webViewCalls.length = 0;

      await t.app.background.linkSaveQueue.enqueue({
        id: "q2",
        url: ARTICLE_URL,
      });
      await settle(t);

      expect(t.webViewCalls).toEqual([
        { surface: "main", method: "reload", args: [] },
      ]);
      expect(t.logic.state.linkSaveQueue.items).toEqual([]);
    });

    it("hides the items of a signed-out account and shows them again after sign-in", async () => {
      t = await setup();
      const cloudSave = mockCloudSave(t);
      const session = makeSession("user-1");
      await signIn(t, session);
      await t.app.background.linkSaveQueue.enqueue({
        id: "q3",
        url: ARTICLE_URL,
      });
      await settle(t);
      expect(t.logic.state.linkSaveQueue.items).toEqual([
        expect.objectContaining({ id: "q3", status: "sending" }),
      ]);

      await signIn(t, null);
      expect(t.logic.state.linkSaveQueue.items).toEqual([]);

      await signIn(t, session);
      await settle(t);
      expect(t.logic.state.linkSaveQueue.items).toEqual([
        expect.objectContaining({ id: "q3" }),
      ]);
      // The first send is still running, so no second send starts.
      expect(cloudSave).toHaveBeenCalledTimes(1);
    });

    it("cleanup disconnects the queue from the Logic", async () => {
      t = await setup();
      const cloudSave = mockCloudSave(t, receipt);
      await signIn(t, makeSession("user-1"));
      await t.logic.cleanup();
      const stateAfterCleanup = { ...t.logic.state };

      // The queue waits for a new session provider, so this does not settle.
      void t.app.background.linkSaveQueue.enqueue({
        id: "q4",
        url: ARTICLE_URL,
      });
      await settle(t);

      expect(t.logic.state).toEqual(stateAfterCleanup);
      expect(cloudSave).not.toHaveBeenCalled();
    });

    it("links a sent share screen save to its processing request", async () => {
      t = await setup({ share: true });
      mockCloudSave(t, receipt);
      await signIn(t, makeSession("user-1"));
      await settle(t);

      const { sharedSavePage } = t.logic.state;
      expect(sharedSavePage).toEqual({
        id: expect.any(String),
        url: ARTICLE_URL,
        requestId: expect.stringContaining("mobile-save-url:"),
        processingRequestId: "proc-1",
        queued: true,
      });
      expect(t.logic.state.nativeShareSavePageLoadingState).toBe("saved");
      expect(t.logic.state.childWebViewState).toEqual(
        expect.objectContaining({
          url: ARTICLE_URL,
          savedUrl: ARTICLE_URL,
          savedUrlSource: "native-share",
        }),
      );
      expect(t.scriptsFor("child")).toHaveLength(1);
      expect(t.scriptsFor("sidebar")[0]).toContain(
        MOBILE_SAVE_URL_RESULT_MESSAGE_TYPE,
      );

      // The reader opens only when the page runtime is ready.
      const stateBeforeOpen = { ...t.logic.state };
      t.logic.operations.openSavedPageReader();
      expect(t.logic.state).toEqual(stateBeforeOpen);
    });

    it("canAnnotateSharedPage needs a share screen for a page with page tools", async () => {
      t = await setup();
      const withPage = (url: string) => ({
        ...t.logic.state,
        sharedSavePage: { id: "share-1", url },
      });

      expect(t.logic.operations.canAnnotateSharedPage(t.logic.state)).toBe(
        false,
      );
      expect(
        t.logic.operations.canAnnotateSharedPage(withPage(ARTICLE_URL)),
      ).toBe(true);
      expect(
        t.logic.operations.canAnnotateSharedPage(
          withPage("https://www.instagram.com/p/ABC123/"),
        ),
      ).toBe(false);
    });
  });

  describe("returning to the dashboard", () => {
    it("after a save failure closes the page view and keeps a loaded dashboard", async () => {
      t = await setup();
      await markMainLoaded(t);
      openChildPage(t);
      sendSidebarSave(t, "old");
      await settle(t);
      expect(t.logic.state.saveUrlRequestFailureState).not.toBeNull();
      expect(t.logic.state.childWebViewState).not.toBeNull();
      const webViewCallsBefore = t.webViewCalls.length;

      t.viewModel().returnToDashboardFromSaveFailure();

      expect(t.logic.state.saveUrlRequestFailureState).toBeNull();
      expect(t.logic.state.childWebViewState).toBeNull();
      expect(t.logic.state.shouldMountChildWebView).toBe(false);
      expect(t.logic.state.isWebViewLoaded).toBe(true);
      expect(t.logic.state.isMainWebViewLoading).toBe(false);
      expect(
        t.webViewCalls
          .slice(webViewCallsBefore)
          .filter((call) => call.method === "reload"),
      ).toEqual([]);
    });

    it("opens the dashboard when the main view shows another page", async () => {
      t = await setup();
      const dashboardUrl = t.logic.state.currentWebViewUrl;
      await markMainLoaded(t);
      openViewerInMainView(t);
      expect(t.logic.state.currentWebViewUrl).toBe(`${ORIGIN}/viewer?id=1`);

      t.viewModel().returnToDashboardFromSaveFailure();

      expect(t.logic.state.currentWebViewUrl).toBe(dashboardUrl);
      expect(t.logic.state.isWebViewLoaded).toBe(false);
      expect(t.logic.state.isMainWebViewLoading).toBe(true);
    });

    it("from the save overlay clears the share screen and reloads the dashboard", async () => {
      t = await setup();
      mockCloudSave(t, receipt);
      await signIn(t, makeSession("user-1"));
      await markMainLoaded(t);
      // The user shares a link while the app shows the dashboard.
      t.logic.receiveInputs(
        t.nextInputs({
          hasShareIntent: true,
          shareIntent: { ...emptyShareIntent, webUrl: ARTICLE_URL },
        }),
      );
      await settle(t);
      expect(t.logic.state.sharedSavePage).not.toBeNull();
      t.webViewCalls.length = 0;

      t.viewModel().returnToDashboardFromSaveOverlay();

      expect(t.logic.state).toEqual(
        expect.objectContaining({
          sharedSavePage: null,
          childWebViewState: null,
          nativeShareSavePageLoadingState: null,
          childRuntimeErrorMessage: null,
          saveUrlRequestFailureState: null,
          mainWebViewError: null,
          isWebViewLoaded: false,
          isMainWebViewLoading: true,
        }),
      );
      expect(t.webViewCalls).toEqual([
        { surface: "main", method: "reload", args: [] },
      ]);
    });
  });
});
