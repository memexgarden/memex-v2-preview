import type {
  ShouldStartLoadRequest,
  WebViewNavigationEvent,
  WebViewOpenWindowEvent,
  WebViewRenderProcessGoneEvent,
} from "react-native-webview/lib/WebViewTypes";
import { MOBILE_VIBRATION_REQUEST_MESSAGE_TYPE } from "@app/common/features/mobile-browser/services/types";
import {
  MOBILE_BROWSER_ACTION_SIDEBAR_VISIBILITY_MESSAGE_TYPE,
  MOBILE_BROWSER_NAVIGATION_COMMAND_MESSAGE_TYPE,
  MOBILE_BROWSER_OPEN_EXTERNAL_URL_MESSAGE_TYPE,
  MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE,
  MOBILE_IMAGE_FULLSCREEN_REQUEST_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_ERROR_REPORT_MESSAGE_TYPE,
  MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE,
  MOBILE_SAVE_URL_REQUEST_MESSAGE_TYPE,
} from "@app/common/features/mobile-browser/types";
import {
  MOBILE_SIDEBAR_PANEL_MESSAGE_TYPE,
  MOBILE_SIDEBAR_READY_MESSAGE_TYPE,
} from "@app/common/features/mobile-browser/utils/page-bridge-protocol";
import { MOBILE_AUTH_REQUIRED_MESSAGE_TYPE } from "@app/common/features/auth/utils/mobile-auth-session-bridge";
import { MOBILE_AUTH_STATE_SYNC_MESSAGE_TYPE } from "@app/common/features/auth/utils/mobile-auth-state-bridge";
import {
  setupWelcomeScreenTest,
  webViewMessage,
} from "./test-welcome-screen-setup";

type Test = Awaited<ReturnType<typeof setupWelcomeScreenTest>>;
type Dispatched = Record<string, unknown>;

const DASHBOARD = "http://127.0.0.1:3000";
const SIDEBAR_PAGE = `${DASHBOARD}/mobile-sidebar/`;
const PAGE_URL = "https://example.com/article";
const SAVE_RESULT = "MEMEX_MOBILE_SAVE_URL_RESULT";
const PANEL = MOBILE_SIDEBAR_PANEL_MESSAGE_TYPE;

const encode = (value: object) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
// The issuer of the token matches the API URL of the test runtime.
const SESSION = {
  accessToken: `${encode({ alg: "none" })}.${encode({ iss: "http://127.0.0.1:54321", sub: "user-1" })}.signature`,
  refreshToken: "refresh",
  expiresAt: null,
  tokenType: "bearer",
  providerToken: null,
  providerRefreshToken: null,
};

const navEvent = (url: string) =>
  ({ nativeEvent: { url } }) as unknown as WebViewNavigationEvent;

const sidebarMessages = (t: Test): Dispatched[] =>
  t.scriptsFor("sidebar").map((script) => {
    const detail = script.split("detail: ")[1]?.split(" }));")[0] ?? "null";
    return JSON.parse(detail) as Dispatched;
  });

const send = (t: Test, type: string, fields: object = {}) =>
  t
    .viewModel()
    .handleSidebarWebViewMessage(
      webViewMessage(SIDEBAR_PAGE, { type, ...fields }),
    );

const openReady = async (t: Test) => {
  t.openPage(PAGE_URL);
  await t.flush();
  t.viewModel().handleSidebarWebViewLoadStart(navEvent(SIDEBAR_PAGE));
  send(t, MOBILE_SIDEBAR_READY_MESSAGE_TYPE);
  await t.flush();
  t.webViewCalls.length = 0;
};

const shouldLoad = (t: Test, url: string, isTopFrame = true) =>
  t.viewModel().handleSidebarShouldStartLoad({
    url,
    isTopFrame,
  } as unknown as ShouldStartLoadRequest);

const PANEL_OPEN = { request: "open", layout: "overlay" };

/** Starts the Logic with a hardware back press that the test can trigger. */
const setupWithBackPress = async () => {
  let press: () => boolean = () => false;
  const t = await setupWelcomeScreenTest({ initialize: false });
  vi.spyOn(
    t.app.services.nativeInteraction,
    "subscribeToHardwareBackPress",
  ).mockImplementation((listener) => {
    press = listener;
    return () => undefined;
  });
  await t.logic.initialize();
  return { t, press: () => press() };
};

// The real test services start slowly when the machine is busy.
vi.setConfig({ testTimeout: 30_000 });

describe("WelcomeScreenLogic sidebar view requests and save", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("records the panel the sidebar view asks for", async () => {
    const t = await setupWelcomeScreenTest();
    await openReady(t);
    const initialState = { ...t.logic.state };
    const panel = (request: string, layout: string, sideWidthPx?: number) =>
      send(t, PANEL, { request, layout, sideWidthPx });
    panel("open", "overlay", 300);
    expect(t.logic.state).toEqual({
      ...initialState,
      sidebarPanel: { isOpen: true, layout: "overlay", sideWidthPx: null },
    });
    panel("open", "side", 320);
    expect(t.logic.state.sidebarPanel).toEqual({
      isOpen: true,
      layout: "side",
      sideWidthPx: 320,
    });
    panel("close", "side", 320);
    expect(t.logic.state.sidebarPanel).toEqual({
      isOpen: false,
      layout: "side",
      sideWidthPx: 320,
    });
    // A side panel needs a width: the request is reported and ignored.
    const report = vi.spyOn(t.app.services.errorHandling, "captureMessage");
    panel("open", "side");
    expect(report).toHaveBeenCalledExactlyOnceWith(
      "The sidebar view asked for a side panel without a width",
      { context: "sidebar-view:panel" },
    );
    expect(t.logic.state.sidebarPanel.isOpen).toBe(false);
    await t.logic.cleanup();
  });

  it("opens links of the sidebar view in the website view", async () => {
    const t = await setupWelcomeScreenTest();
    await openReady(t);
    const url = "https://other.example.org/page";
    const savedUrl = "https://saved.example.org/";
    send(t, MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE, {
      url,
      savedUrl,
      selectorId: "sel-1",
    });
    expect(t.logic.state.childWebViewState).toMatchObject({
      url,
      openedUrl: url,
      savedUrl,
      selectorId: "sel-1",
      isLoading: true,
    });
    const before = t.logic.state.childWebViewState;
    send(t, MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE, { url: "mailto:a@b.org" });
    expect(t.logic.state.childWebViewState).toBe(before);
    // A YouTube link shows the action sidebar.
    send(t, MOBILE_BROWSER_ACTION_SIDEBAR_VISIBILITY_MESSAGE_TYPE, {
      isVisible: false,
      reason: "user-preference",
    });
    expect(t.logic.state.mobileActionSidebarVisible).toBe(false);
    const youtube = "https://www.youtube.com/watch?v=abc";
    send(t, MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE, { url: youtube });
    expect(t.logic.state.mobileActionSidebarVisible).toBe(true);
    expect(t.logic.state.childWebViewState?.url).toBe(youtube);
    await t.logic.cleanup();
  });

  it("opens a Memex viewer link in the main view and releases the sidebar view", async () => {
    const t = await setupWelcomeScreenTest();
    await openReady(t);
    send(t, PANEL, PANEL_OPEN);
    const viewerUrl = `${DASHBOARD}/dashboard?mobileViewer=1&item=1`;
    send(t, MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE, { url: viewerUrl });
    await t.flush();
    expect(t.logic.state.childWebViewState).toBeNull();
    expect(t.logic.state.currentWebViewUrl).toBe(viewerUrl);
    expect(t.logic.state.sidebarPanel).toEqual({
      isOpen: false,
      layout: "overlay",
      sideWidthPx: null,
    });
    t.openPage(PAGE_URL);
    await t.flush();
    expect(sidebarMessages(t)).toEqual([]);
    await t.logic.cleanup();
  });

  it("passes simple requests of the sidebar view on", async () => {
    const t = await setupWelcomeScreenTest();
    await openReady(t);
    const vibrate = vi.spyOn(t.app.services.nativeInteraction, "vibrate");
    const openUrl = vi
      .spyOn(t.app.services.nativeLinking, "openUrl")
      .mockResolvedValue(undefined);
    send(t, MOBILE_VIBRATION_REQUEST_MESSAGE_TYPE, { pattern: 40 });
    expect(vibrate).toHaveBeenCalledExactlyOnceWith(40);
    const external = MOBILE_BROWSER_OPEN_EXTERNAL_URL_MESSAGE_TYPE;
    send(t, external, { url: "https://external.example.org/" });
    send(t, external, { url: "mailto:a@example.org" });
    expect(openUrl).toHaveBeenCalledExactlyOnceWith(
      "https://external.example.org/",
    );
    const command = MOBILE_BROWSER_NAVIGATION_COMMAND_MESSAGE_TYPE;
    send(t, command, { command: "forward" });
    expect(t.webViewCalls).toEqual([
      { surface: "child", method: "goForward", args: [] },
    ]);
    // Only the preference of the person is saved.
    const visibility = MOBILE_BROWSER_ACTION_SIDEBAR_VISIBILITY_MESSAGE_TYPE;
    send(t, visibility, { isVisible: false });
    expect(t.logic.state.mobileActionSidebarVisible).toBe(true);
    send(t, visibility, { isVisible: false, reason: "user-preference" });
    expect(t.logic.state.mobileActionSidebarVisible).toBe(false);
    send(t, command, { command: "back" });
    await t.flush();
    expect(t.logic.state.childWebViewState).toBeNull();
    await t.logic.cleanup();
  });

  it("reports errors of the sidebar view with its own context and class", async () => {
    const t = await setupWelcomeScreenTest();
    await openReady(t);
    const errors = vi.spyOn(t.app.services.errorHandling, "captureError");
    const messages = vi.spyOn(t.app.services.errorHandling, "captureMessage");
    send(t, MOBILE_CONTENT_SCRIPT_ERROR_REPORT_MESSAGE_TYPE, {
      kind: "error",
      message: "boom",
      context: "rpc",
      errorClass: "red",
    });
    send(t, MOBILE_CONTENT_SCRIPT_ERROR_REPORT_MESSAGE_TYPE, {
      kind: "message",
      message: "note",
    });
    send(t, MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE, { error: "bad" });
    expect(errors.mock.calls).toEqual([
      [
        expect.objectContaining({ message: "boom" }),
        { context: "sidebar-view:sidebar-runtime:rpc", errorClass: "red" },
      ],
      [
        new Error("bad"),
        { context: "sidebar-view:boot", errorClass: "yellow" },
      ],
    ]);
    expect(messages).toHaveBeenCalledExactlyOnceWith("note", {
      context: "sidebar-view:sidebar-runtime",
    });
    await t.logic.cleanup();
  });

  it("sends the results of native requests of the sidebar view into the sidebar view", async () => {
    const t = await setupWelcomeScreenTest();
    await openReady(t);
    vi.spyOn(t.app.services.nativeShare, "share").mockRejectedValue(
      new Error("share failed"),
    );
    const base = { source: "test" };
    send(t, "MEMEX_MOBILE_UPGRADE_REQUEST", { ...base, requestId: "up-1" });
    send(t, "MEMEX_MOBILE_RESTORE_PURCHASE_REQUEST", {
      ...base,
      requestId: "re-1",
    });
    send(t, "MEMEX_MOBILE_SHARE_REQUEST", {
      ...base,
      requestId: "sh-1",
      url: PAGE_URL,
    });
    await t.flush();
    const [upgrade, restore, share] = t.scriptsFor("sidebar");
    expect(t.webViewCalls).toHaveLength(3);
    expect(upgrade).toContain("memex-mobile-upgrade-result");
    expect(upgrade).toContain("up-1");
    expect(restore).toContain("re-1");
    expect(share).toContain("share failed");
    await t.logic.cleanup();
  });

  it("takes an image, the auth state and an auth request from the sidebar view", async () => {
    const t = await setupWelcomeScreenTest();
    await openReady(t);
    await t.flush();
    const initialAuth = { ...t.app.globalLogic.plugins.auth.state };
    const image = { url: "https://example.com/a.png", altText: "alt" };
    send(t, MOBILE_IMAGE_FULLSCREEN_REQUEST_MESSAGE_TYPE, image);
    expect(t.logic.state.imageFullscreenState).toEqual(image);
    send(t, MOBILE_AUTH_STATE_SYNC_MESSAGE_TYPE, {
      hasAuthSession: true,
      userId: "user-9",
    });
    await vi.waitFor(() =>
      expect(t.app.globalLogic.plugins.auth.state).toEqual({
        ...initialAuth,
        syncWebAuthState: "success",
        hasAuthSession: true,
        currentUserId: "user-9",
      }),
    );
    // The website view opened without a session: its sign-in view is open.
    // It stays; with a known session the request closes it.
    const signInView = t.logic.state.authWebViewState;
    expect(signInView).toMatchObject({ openerSurface: "child" });
    send(t, MOBILE_AUTH_REQUIRED_MESSAGE_TYPE, { reason: "sidebar-sign-in" });
    expect(t.logic.state.authWebViewState).toBe(signInView);
    t.app.globalLogic.plugins.auth.setNativeAuthSession(SESSION);
    send(t, MOBILE_AUTH_REQUIRED_MESSAGE_TYPE, { reason: "sidebar-sign-in" });
    expect(t.logic.state.authWebViewState).toBeNull();
    await t.logic.cleanup();
  });

  it("closes the panel on a hardware back press, or first an open overlay of the sidebar view", async () => {
    const { t, press } = await setupWithBackPress();
    await openReady(t);
    send(t, PANEL, { request: "open", layout: "side", sideWidthPx: 320 });
    send(t, MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE, { hasOpenOverlay: true });
    expect(press()).toBe(true);
    expect(sidebarMessages(t)).toEqual([
      { type: "MEMEX_MOBILE_OVERLAY_BACK_REQUEST" },
    ]);
    expect(t.logic.state.sidebarPanel.isOpen).toBe(true);
    send(t, MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE, { hasOpenOverlay: false });
    expect(press()).toBe(true);
    expect(t.logic.state.sidebarPanel).toEqual({
      isOpen: false,
      layout: "side",
      sideWidthPx: 320,
    });
    expect(sidebarMessages(t).slice(1)).toEqual([
      { type: PANEL, request: "close", layout: "side", sideWidthPx: 320 },
    ]);
    // A sidebar view that loads again is not ready: no message for it.
    t.viewModel().handleSidebarWebViewLoadStart(navEvent(SIDEBAR_PAGE));
    send(t, PANEL, PANEL_OPEN);
    expect(t.logic.state.sidebarPanel.isOpen).toBe(true);
    expect(press()).toBe(true);
    expect(t.logic.state.sidebarPanel.isOpen).toBe(false);
    expect(sidebarMessages(t)).toHaveLength(2);
    await t.logic.cleanup();
  });

  it("stays on the sidebar page and opens other web links in the website view", async () => {
    const t = await setupWelcomeScreenTest();
    await openReady(t);
    expect(shouldLoad(t, `${SIDEBAR_PAGE}?mobileApp=1`)).toBe(true);
    expect(
      shouldLoad(t, `${DASHBOARD}/dashboard#access_token=a&refresh_token=b`),
    ).toBe(false);
    expect(shouldLoad(t, "https://frame.example.org/ad", false)).toBe(true);
    expect(shouldLoad(t, "about:blank", false)).toBe(true);
    expect(shouldLoad(t, "intent://frame", false)).toBe(false);
    expect(t.logic.state.childWebViewState?.url).toBe(PAGE_URL);
    expect(shouldLoad(t, "https://link.example.org/target")).toBe(false);
    expect(t.logic.state.childWebViewState?.url).toBe(
      "https://link.example.org/target",
    );
    const before = t.logic.state.childWebViewState;
    expect(shouldLoad(t, "tel:123")).toBe(false);
    expect(t.logic.state.childWebViewState).toBe(before);
    const openWindow = (targetUrl: string) =>
      t.viewModel().handleSidebarOpenWindow({
        nativeEvent: { targetUrl },
      } as unknown as WebViewOpenWindowEvent);
    openWindow("https://window.example.org/");
    expect(t.logic.state.childWebViewState?.url).toBe(
      "https://window.example.org/",
    );
    openWindow("javascript:void(0)");
    expect(t.logic.state.childWebViewState?.url).toBe(
      "https://window.example.org/",
    );
    await t.logic.cleanup();
  });

  it("mounts a new sidebar view after its render process is gone", async () => {
    const t = await setupWelcomeScreenTest();
    await openReady(t);
    send(t, PANEL, PANEL_OPEN);
    const initialState = { ...t.logic.state };
    const captureError = vi.spyOn(t.app.services.errorHandling, "captureError");
    const gone = (didCrash: boolean) =>
      t.viewModel().handleSidebarWebViewRenderProcessGone({
        nativeEvent: { didCrash },
      } as unknown as WebViewRenderProcessGoneEvent);
    gone(true);
    expect(captureError).toHaveBeenCalledExactlyOnceWith(
      new Error("Sidebar WebView render process gone"),
      {
        context: "sidebar-view:render-process-gone:crash",
        errorClass: "yellow",
      },
    );
    expect(t.logic.state).toEqual({
      ...initialState,
      sidebarPanel: { isOpen: false, layout: "overlay", sideWidthPx: null },
      sidebarViewReloadKey: 1,
    });
    // The new view is not trusted before it reports its load.
    send(t, PANEL, PANEL_OPEN);
    expect(t.logic.state.sidebarPanel.isOpen).toBe(false);
    gone(false);
    expect(captureError).toHaveBeenLastCalledWith(
      new Error("Sidebar WebView render process gone"),
      {
        context: "sidebar-view:render-process-gone:killed",
        errorClass: "yellow",
      },
    );
    expect(t.logic.state.sidebarViewReloadKey).toBe(2);
    await t.logic.cleanup();
  });

  const SAVED = "https://example.com/save-me";
  const requestSave = (t: Test, url = SAVED) =>
    send(t, MOBILE_SAVE_URL_REQUEST_MESSAGE_TYPE, { requestId: "save-1", url });
  const result = (fields: object) => ({
    type: SAVE_RESULT,
    requestId: "save-1",
    url: SAVED,
    ...fields,
  });
  const openSignedIn = async () => {
    const t = await setupWelcomeScreenTest();
    await openReady(t);
    t.app.globalLogic.plugins.auth.setNativeAuthSession(SESSION);
    await t.flush();
    return t;
  };

  it("saves the page with the native session and tells the sidebar view", async () => {
    const t = await openSignedIn();
    const save = vi
      .spyOn(t.app.background.welcome, "saveSidebarPage")
      .mockResolvedValue(undefined);
    requestSave(t);
    expect(save).toHaveBeenCalledExactlyOnceWith({
      url: SAVED,
      authSession: SESSION,
    });
    await t.flush();
    // The save also marks the page as saved in the page context.
    expect(sidebarMessages(t)).toEqual([
      result({ ok: true }),
      {
        type: "MEMEX_MOBILE_SIDEBAR_PAGE_CONTEXT",
        context: expect.objectContaining({ url: PAGE_URL, savedUrl: SAVED }),
      },
    ]);
    await t.logic.cleanup();
  });

  it("tells the sidebar view when the save fails", async () => {
    const t = await openSignedIn();
    vi.spyOn(t.app.background.welcome, "saveSidebarPage").mockRejectedValue(
      new Error("no credits"),
    );
    requestSave(t);
    await t.flush();
    expect(sidebarMessages(t)).toEqual([
      result({ ok: false, error: "no credits" }),
    ]);
    await t.logic.cleanup();
  });

  it("answers a save request without a session as signed out, and ignores other URLs", async () => {
    const t = await setupWelcomeScreenTest();
    await openReady(t);
    const save = vi.spyOn(t.app.background.welcome, "saveSidebarPage");
    requestSave(t, "mailto:a@example.org");
    await t.flush();
    expect(sidebarMessages(t)).toEqual([]);
    requestSave(t);
    await t.flush();
    expect(save).not.toHaveBeenCalled();
    expect(sidebarMessages(t)).toEqual([
      result({ ok: false, error: "Sign in required to save this URL." }),
    ]);
    await t.logic.cleanup();
  });

  it("gives no result for a save that finishes after cleanup", async () => {
    vi.useFakeTimers();
    const t = await openSignedIn();
    let finish: () => void = () => undefined;
    const save = vi
      .spyOn(t.app.background.welcome, "saveSidebarPage")
      .mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            finish = resolve;
          }),
      );
    requestSave(t);
    expect(save).toHaveBeenCalledTimes(1);
    await t.logic.cleanup();
    finish();
    await t.flush();
    vi.advanceTimersByTime(60_000);
    expect(sidebarMessages(t)).toEqual([]);
    expect(t.scriptsFor("child")).toEqual([]);
  });
});
