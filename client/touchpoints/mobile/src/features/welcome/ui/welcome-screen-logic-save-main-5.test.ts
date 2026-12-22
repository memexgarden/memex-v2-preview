import type {
  ShouldStartLoadRequest,
  WebViewOpenWindowEvent,
} from "react-native-webview/lib/WebViewTypes";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import { MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE } from "@app/common/features/mobile-browser/mobile-browser-bridge";
import {
  setupWelcomeScreenTest,
  webViewMessage,
} from "./welcome-screen-test-setup";

const API_ORIGIN = "http://127.0.0.1:54321";
const ORIGIN = "http://127.0.0.1:3000";
const EXTERNAL_URL = "https://example.com/page";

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

const openWindowEvent = (targetUrl: string) =>
  ({ nativeEvent: { targetUrl } }) as unknown as WebViewOpenWindowEvent;

const loadRequest = (url: string, isTopFrame = true) =>
  ({ url, isTopFrame }) as unknown as ShouldStartLoadRequest;

describe("WelcomeScreenLogic main web view requests", () => {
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
  const openMemexPageInMainView = (path = "/viewer?id=1") =>
    t.viewModel().handleChildShouldStartLoad(loadRequest(`${ORIGIN}${path}`));
  const sendMain = (data: unknown, frameUrl = dashboardUrl) =>
    t.viewModel().handleWebViewMessage(webViewMessage(frameUrl, data));

  describe("load requests", () => {
    it.each([
      ["a web page", EXTERNAL_URL, true, true],
      ["a Memex page", `${ORIGIN}/viewer?id=1`, true, true],
      [
        "a Memex page with a session fragment",
        `${ORIGIN}/dashboard#access_token=a&refresh_token=b`,
        true,
        false,
      ],
      ["an app link", "mailto:person@example.com", true, false],
      ["an app scheme in a frame", "intent://scan#Intent;end", false, false],
      ["a blank document", "about:blank", true, false],
      ["a blank frame", "about:blank", false, true],
    ])("main view: %s", async (_name, url, isTopFrame, allowed) => {
      await setupDashboard();
      const before = { ...t.logic.state };

      expect(
        t.viewModel().handleShouldStartLoad(loadRequest(url, isTopFrame)),
      ).toBe(allowed);
      expect(t.logic.state).toEqual(before);
    });

    it("blocks a top-level sign-in page in the main view and asks for the auth view", async () => {
      await setupDashboard();
      await t.app.globalLogic.plugins.auth.setWebAuthState({
        hasAuthSession: false,
      });
      const googleUrl = "https://accounts.google.com/o/oauth2/v2/auth?x=1";

      expect(
        t.viewModel().handleShouldStartLoad(loadRequest(googleUrl, false)),
      ).toBe(true);
      expect(t.logic.state.authWebViewState).toBeNull();
      // Another surface keeps the website's own sign-in.
      expect(
        t.viewModel().handleChildShouldStartLoad(loadRequest(googleUrl)),
      ).toBe(true);
      expect(t.logic.state.authWebViewState).toBeNull();

      expect(t.viewModel().handleShouldStartLoad(loadRequest(googleUrl))).toBe(
        false,
      );

      expect(t.logic.state.authWebViewState).toEqual({
        url: dashboardUrl.replace("/dashboard", "/auth"),
        openerSurface: "main",
        reason: "main-webview-oauth-navigation",
      });
    });

    it("blocks a sign-in page without the auth view when a session exists", async () => {
      await setupDashboard();
      t.app.globalLogic.plugins.auth.setNativeAuthSession(
        makeSession("user-1"),
      );
      await t.flush();

      expect(
        t
          .viewModel()
          .handleShouldStartLoad(
            loadRequest("https://accounts.google.com/o/oauth2/v2/auth"),
          ),
      ).toBe(false);
      expect(t.logic.state.authWebViewState).toBeNull();
    });
  });

  describe("new windows", () => {
    it("ignores an empty target and an app link", async () => {
      await setupDashboard();
      const openUrl = vi.spyOn(t.app.services.nativeLinking, "openUrl");
      const before = { ...t.logic.state };

      t.viewModel().handleOpenWindow(openWindowEvent(""));
      t.viewModel().handleOpenWindow(
        openWindowEvent("mailto:person@example.com"),
      );

      expect(t.logic.state).toEqual(before);
      expect(openUrl).not.toHaveBeenCalled();
    });

    it("opens a web link from the dashboard in the page view", async () => {
      await setupDashboard();
      const before = { ...t.logic.state };
      t.viewModel().handleOpenWindow(openWindowEvent(EXTERNAL_URL));

      expect(t.logic.state.currentWebViewUrl).toBe(before.currentWebViewUrl);
      expect(t.logic.state.childWebViewState).toEqual(
        expect.objectContaining({ url: EXTERNAL_URL, openedUrl: EXTERNAL_URL }),
      );
    });

    it("opens a web link in the main view when another page is shown", async () => {
      await setupDashboard();
      openMemexPageInMainView();
      t.viewModel().handleOpenWindow(
        openWindowEvent("https://example.com/next"),
      );

      expect(t.logic.state.currentWebViewUrl).toBe("https://example.com/next");
      expect(t.logic.state.childWebViewState).toBeNull();
    });

    it("opens a viewer destination in the main view", async () => {
      await setupDashboard();
      const viewerUrl = `${ORIGIN}/dashboard?mobileViewer=1&contentId=7`;
      t.viewModel().handleOpenWindow(openWindowEvent(viewerUrl));

      expect(t.logic.state.currentWebViewUrl).toBe(viewerUrl);
      expect(t.logic.state.childWebViewState).toBeNull();
      expect(t.logic.state.isMainWebViewLoading).toBe(true);
    });

    it("sends a web link out of the app from the auth page", async () => {
      await setupDashboard();
      const openUrl = vi
        .spyOn(t.app.services.nativeLinking, "openUrl")
        .mockResolvedValue(undefined);
      openMemexPageInMainView("/auth");
      t.viewModel().handleOpenWindow(openWindowEvent(EXTERNAL_URL));

      expect(openUrl).toHaveBeenCalledWith(EXTERNAL_URL);
      expect(t.logic.state.childWebViewState).toBeNull();
    });
  });

  describe("open URL message", () => {
    const openUrlMessage = (fields: object) => ({
      type: MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE,
      ...fields,
    });

    it("opens a web page from the dashboard in the page view with its save and selector", async () => {
      await setupDashboard();
      sendMain(
        openUrlMessage({
          url: EXTERNAL_URL,
          savedUrl: "https://example.com/saved",
          selectorId: "sel-1",
        }),
      );

      expect(t.logic.state.currentWebViewUrl).toBe(dashboardUrl);
      expect(t.logic.state.childWebViewState).toEqual(
        expect.objectContaining({
          url: EXTERNAL_URL,
          savedUrl: "https://example.com/saved",
          selectorId: "sel-1",
        }),
      );
    });

    it("opens a viewer destination in the main view", async () => {
      await setupDashboard();
      const viewerUrl = `${ORIGIN}/dashboard?mobileViewer=1&contentId=9`;
      sendMain(openUrlMessage({ url: viewerUrl }));

      expect(t.logic.state.currentWebViewUrl).toBe(viewerUrl);
      expect(t.logic.state.childWebViewState).toBeNull();
    });

    it("opens a page in the main view from another Memex page, and then ignores Memex messages", async () => {
      await setupDashboard();
      const viewerUrl = `${ORIGIN}/viewer?id=1`;
      openMemexPageInMainView();
      sendMain(openUrlMessage({ url: "https://example.com/two" }), viewerUrl);
      expect(t.logic.state.currentWebViewUrl).toBe("https://example.com/two");
      expect(t.logic.state.childWebViewState).toBeNull();

      // The main view now shows another site, so this message is not trusted.
      sendMain(openUrlMessage({ url: "https://example.com/three" }), viewerUrl);
      expect(t.logic.state.currentWebViewUrl).toBe("https://example.com/two");
    });

    it("opens a page in the page view from another Memex page when asked to return", async () => {
      await setupDashboard();
      const viewerUrl = `${ORIGIN}/viewer?id=1`;
      openMemexPageInMainView();
      sendMain(
        openUrlMessage({
          url: "https://example.com/three",
          returnToDashboard: true,
        }),
        viewerUrl,
      );

      expect(t.logic.state.currentWebViewUrl).toBe(viewerUrl);
      expect(t.logic.state.childWebViewState?.url).toBe(
        "https://example.com/three",
      );
    });

    it("ignores a message from a page that is not Memex", async () => {
      await setupDashboard();
      const before = { ...t.logic.state };
      sendMain(openUrlMessage({ url: EXTERNAL_URL }), "https://evil.example/");

      expect(t.logic.state).toEqual(before);
    });
  });
});
