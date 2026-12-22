import type {
  ShouldStartLoadRequest,
  WebViewErrorEvent,
  WebViewHttpErrorEvent,
  WebViewNavigation,
  WebViewNavigationEvent,
  WebViewRenderProcessGoneEvent,
} from "react-native-webview/lib/WebViewTypes";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import { MOBILE_WEBVIEW_READY_MESSAGE_TYPE } from "@app/common/features/mobile-browser/mobile-browser-bridge";
import {
  setupWelcomeScreenTest,
  webViewMessage,
} from "./test-welcome-screen-setup";

const API_ORIGIN = "http://127.0.0.1:54321";
const ORIGIN = "http://127.0.0.1:3000";
const EXTERNAL_URL = "https://example.com/page";
const FALLBACK_MS = 5_000;

type Setup = Awaited<ReturnType<typeof setupWelcomeScreenTest>>;

const base64Url = (value: object) =>
  btoa(JSON.stringify(value))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

const makeSession = (userId: string): AuthSessionPayload => ({
  accessToken: `${base64Url({ alg: "HS256" })}.${base64Url({ sub: userId, iss: `${API_ORIGIN}/api/v1/auth` })}.sig`,
  refreshToken: `refresh-${userId}`,
  expiresAt: Math.floor(Date.now() / 1000) + 3600,
  tokenType: "bearer",
  providerToken: null,
  providerRefreshToken: null,
});

const setup = async (): Promise<Setup> => {
  const t = await setupWelcomeScreenTest();
  await t.flush();
  return t;
};

const settle = async (t: Setup) => {
  for (let index = 0; index < 20; index++) await t.flush();
};

const mockSuccessfulSave = (t: Setup) =>
  vi
    .spyOn(t.app.services.welcomeCloud, "saveContentEntity")
    .mockResolvedValue({ ok: true, processingRequestId: "proc-1" });

const loadRequest = (url: string) =>
  ({ url, isTopFrame: true }) as unknown as ShouldStartLoadRequest;

const loadEvent = (url: string, extra: object = {}) =>
  ({
    nativeEvent: {
      url,
      title: "",
      loading: false,
      canGoBack: false,
      canGoForward: false,
      lockIdentifier: 0,
      ...extra,
    },
  }) as unknown as WebViewNavigationEvent;

const navigation = (url: string, canGoBack = false) =>
  ({
    url,
    title: "",
    loading: false,
    canGoBack,
    canGoForward: false,
    lockIdentifier: 0,
  }) as unknown as WebViewNavigation;

const errorEvent = (fields: object) =>
  ({ nativeEvent: fields }) as unknown as WebViewErrorEvent;

describe("WelcomeScreenLogic main web view", () => {
  let t: Setup;
  let dashboardUrl: string;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(async () => {
    await t.logic.cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const setupDashboard = async () => {
    t = await setup();
    dashboardUrl = t.logic.state.currentWebViewUrl ?? "";
    expect(dashboardUrl).toContain(`${ORIGIN}/dashboard?`);
  };
  /** A Memex page that is not the dashboard opens in the main view. */
  const openViewerInMainView = () =>
    t
      .viewModel()
      .handleChildShouldStartLoad(loadRequest(`${ORIGIN}/viewer?id=1`));
  const sendMain = (data: unknown, frameUrl = dashboardUrl) =>
    t.viewModel().handleWebViewMessage(webViewMessage(frameUrl, data));
  const sendReady = (frameUrl = dashboardUrl) =>
    sendMain(
      { type: MOBILE_WEBVIEW_READY_MESSAGE_TYPE, surface: "dashboard" },
      frameUrl,
    );

  describe("opening pages", () => {
    it("starts loading a page and drops a session fragment from its URL", async () => {
      await setupDashboard();
      sendReady();
      t.viewModel().handleMainWebViewError(
        errorEvent({ code: -1, description: "offline", url: dashboardUrl }),
      );
      const before = { ...t.logic.state };
      expect(before.mainWebViewError).not.toBeNull();

      t.viewModel().handleChildShouldStartLoad(
        loadRequest(`${ORIGIN}/viewer?id=1#access_token=a&refresh_token=b`),
      );

      expect(t.logic.state).toEqual({
        ...before,
        currentWebViewUrl: `${ORIGIN}/viewer?id=1`,
        mainWebViewError: null,
        isWebViewLoaded: false,
        isMainWebViewLoading: true,
      });
    });

    it("ensureDashboardInMainWebView keeps the dashboard and opens it from another page", async () => {
      await setupDashboard();
      sendReady();
      const loadedState = { ...t.logic.state };
      t.logic.operations.ensureDashboardInMainWebView();
      expect(t.logic.state).toEqual(loadedState);

      openViewerInMainView();
      expect(t.logic.state.currentWebViewUrl).toBe(`${ORIGIN}/viewer?id=1`);
      t.logic.operations.ensureDashboardInMainWebView();

      expect(t.logic.state).toEqual({
        ...loadedState,
        isWebViewLoaded: false,
        isMainWebViewLoading: true,
      });
    });
  });

  describe("ready message", () => {
    it("marks the view loaded and ends the loader", async () => {
      await setupDashboard();
      const before = { ...t.logic.state };
      expect(before).toEqual({
        ...before,
        isWebViewLoaded: false,
        isMainWebViewLoading: true,
      });

      sendReady();

      expect(t.logic.state).toEqual({
        ...before,
        isWebViewLoaded: true,
        isMainWebViewLoading: false,
      });
    });

    it("ignores unknown senders, unreadable data and pages that are not Memex", async () => {
      await setupDashboard();
      const before = { ...t.logic.state };

      sendReady("https://evil.example/dashboard");
      sendMain("not json");
      expect(t.logic.state).toEqual(before);

      // The top-level page is another site: the frame's own origin is not enough.
      t.viewModel().handleNavigationStateChange(navigation(EXTERNAL_URL));
      sendReady(dashboardUrl);
      expect(t.logic.state).toEqual(before);

      t.viewModel().handleNavigationStateChange(navigation(dashboardUrl));
      sendReady();
      expect(t.logic.state.isWebViewLoaded).toBe(true);
    });
  });

  describe("load end and the ready fallback", () => {
    it("keeps the loader of a Memex page until the first paint or the fallback delay", async () => {
      await setupDashboard();
      const before = { ...t.logic.state };

      t.viewModel().handleWebViewLoadEnd(loadEvent(dashboardUrl));
      expect(t.logic.state).toEqual({ ...before, isWebViewLoaded: true });

      await vi.advanceTimersByTimeAsync(FALLBACK_MS - 1);
      expect(t.logic.state.isMainWebViewLoading).toBe(true);
      await vi.advanceTimersByTimeAsync(1);
      expect(t.logic.state).toEqual({
        ...before,
        isWebViewLoaded: true,
        isMainWebViewLoading: false,
      });
    });

    it("a second load end does not move the fallback deadline", async () => {
      await setupDashboard();
      t.viewModel().handleWebViewLoadEnd(loadEvent(dashboardUrl));
      await vi.advanceTimersByTimeAsync(3_000);
      t.viewModel().handleWebViewLoadEnd(loadEvent(dashboardUrl));
      await vi.advanceTimersByTimeAsync(FALLBACK_MS - 3_000);

      expect(t.logic.state.isMainWebViewLoading).toBe(false);
    });

    it("ends the loader at once for another site or for an error", async () => {
      await setupDashboard();
      t.viewModel().handleWebViewLoadEnd(loadEvent(EXTERNAL_URL));
      expect(t.logic.state.isMainWebViewLoading).toBe(false);
      expect(t.logic.state.isWebViewLoaded).toBe(true);

      openViewerInMainView();
      expect(t.logic.state.isMainWebViewLoading).toBe(true);
      t.viewModel().handleWebViewLoadEnd(
        loadEvent(dashboardUrl, { code: -1, description: "failed" }),
      );
      expect(t.logic.state.isMainWebViewLoading).toBe(false);
    });

    it.each([
      ["the ready message", () => sendReady()],
      [
        "a load failure",
        () => t.viewModel().handleMainWebViewError(errorEvent({ code: -1 })),
      ],
    ])("%s cancels the fallback", async (_name, cancel) => {
      await setupDashboard();
      mockSuccessfulSave(t);
      t.app.globalLogic.plugins.auth.setNativeAuthSession(
        makeSession("user-1"),
      );
      t.viewModel().handleWebViewLoadEnd(loadEvent(dashboardUrl));
      cancel();
      // A saved link reloads the dashboard and shows the loader again.
      await t.app.background.linkSaveQueue.enqueue({
        id: "q1",
        url: EXTERNAL_URL,
      });
      await settle(t);
      expect(t.logic.state.isMainWebViewLoading).toBe(true);

      await vi.advanceTimersByTimeAsync(FALLBACK_MS * 2);

      expect(t.logic.state.isMainWebViewLoading).toBe(true);
    });

    it("opening a page and cleanup cancel the fallback", async () => {
      await setupDashboard();
      t.viewModel().handleWebViewLoadEnd(loadEvent(dashboardUrl));
      openViewerInMainView();
      await vi.advanceTimersByTimeAsync(FALLBACK_MS * 2);
      expect(t.logic.state.isMainWebViewLoading).toBe(true);

      t.viewModel().handleWebViewLoadEnd(loadEvent(dashboardUrl));
      await t.logic.cleanup();
      await vi.advanceTimersByTimeAsync(FALLBACK_MS * 2);
      expect(t.logic.state.isMainWebViewLoading).toBe(true);
    });
  });

  describe("load errors", () => {
    it("shows an error page for a failed load and ends the loader", async () => {
      await setupDashboard();
      const captureError = vi.spyOn(
        t.app.services.errorHandling,
        "captureError",
      );
      const before = { ...t.logic.state };
      t.viewModel().handleMainWebViewError(
        errorEvent({
          code: -1009,
          description: "The Internet connection appears to be offline.",
          url: "https://example.com/down",
        }),
      );

      expect(t.logic.state).toEqual({
        ...before,
        mainWebViewError: {
          url: "https://example.com/down",
          description: "The Internet connection appears to be offline.",
        },
        isMainWebViewLoading: false,
      });
      expect(captureError).toHaveBeenCalledWith(
        new Error("Main WebView error"),
        { context: "main-webview:error:-1009", errorClass: "yellow" },
      );
    });

    it("falls back to the current page and a default text", async () => {
      await setupDashboard();
      t.viewModel().handleMainWebViewError(errorEvent({ code: -2 }));

      expect(t.logic.state.mainWebViewError).toEqual({
        url: dashboardUrl,
        description: "This site did not load.",
      });
    });

    it("reports an HTTP error with its status", async () => {
      await setupDashboard();
      const captureError = vi.spyOn(
        t.app.services.errorHandling,
        "captureError",
      );
      t.viewModel().handleMainWebViewHttpError({
        nativeEvent: { statusCode: 503, url: "" },
      } as unknown as WebViewHttpErrorEvent);

      expect(t.logic.state.mainWebViewError).toEqual({
        url: dashboardUrl,
        description: "This site returned HTTP 503.",
      });
      expect(t.logic.state.isMainWebViewLoading).toBe(false);
      expect(captureError).toHaveBeenCalledWith(
        new Error("Main WebView HTTP error"),
        { context: "main-webview:http-error:503", errorClass: "yellow" },
      );
    });

    it("reports a stopped browser process as a crash or a kill", async () => {
      await setupDashboard();
      const captureError = vi.spyOn(
        t.app.services.errorHandling,
        "captureError",
      );
      const goneEvent = (didCrash: boolean) =>
        ({
          nativeEvent: { didCrash },
        }) as unknown as WebViewRenderProcessGoneEvent;

      t.viewModel().handleMainWebViewRenderProcessGone(goneEvent(true));
      t.viewModel().handleMainWebViewRenderProcessGone(goneEvent(false));

      expect(t.logic.state.mainWebViewError).toEqual({
        url: dashboardUrl,
        description: "The embedded browser process stopped.",
      });
      expect(captureError.mock.calls.map((call) => call[1])).toEqual([
        {
          context: "main-webview:render-process-gone:crash",
          errorClass: "yellow",
        },
        {
          context: "main-webview:render-process-gone:killed",
          errorClass: "yellow",
        },
      ]);
    });
  });
});
