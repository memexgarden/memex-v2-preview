import type {
  ShouldStartLoadRequest,
  WebViewErrorEvent,
  WebViewNavigation,
  WebViewNavigationEvent,
  WebViewOpenWindowEvent,
} from "react-native-webview/lib/WebViewTypes";
import {
  MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_UI_READY_MESSAGE_TYPE,
} from "@app/common/features/mobile-browser/mobile-browser-bridge";
import {
  setupWelcomeScreenTest,
  webViewMessage,
} from "./test-welcome-screen-setup";

const MEMEX = "http://127.0.0.1:3000";
const SITE = "https://example.com/article";
const VIEWER = `${MEMEX}/dashboard?mobileViewer=1&id=7`;
const SOURCE = "globalThis.__sidebarRuntime = 1;";

const manifest = {
  enabled: true,
  protocolVersion: 3,
  version: "runtime-1",
  scriptUrl: `${MEMEX}/sidebar-runtime/core.js`,
};
const response = (body: unknown) => ({
  ok: true,
  status: 200,
  json: async () => body,
  text: async () => String(body),
});

async function setup() {
  const t = await setupWelcomeScreenTest();
  // The real cache reads the runtime through this service.
  const fetch = vi
    .spyOn(t.app.services.mobileContentScript, "fetch")
    .mockImplementation(async (url) =>
      response(url.endsWith("manifest.json") ? manifest : SOURCE),
    );
  const openLink = vi
    .spyOn(t.app.services.nativeLinking, "openUrl")
    .mockResolvedValue(undefined);
  const captureError = vi.spyOn(t.app.services.errorHandling, "captureError");
  const settle = () => vi.advanceTimersByTimeAsync(0);
  const child = () => t.webViewCalls.filter((call) => call.surface === "child");
  return { ...t, fetch, openLink, captureError, settle, child };
}
type Test = Awaited<ReturnType<typeof setup>>;

const navState = (url: string, extra: object = {}) =>
  ({
    url,
    title: "",
    loading: false,
    canGoBack: false,
    canGoForward: false,
    ...extra,
  }) as unknown as WebViewNavigation;
const loadEvent = (url: string, extra: object = {}) =>
  ({
    nativeEvent: { ...navState(url, extra), lockIdentifier: 0 },
  }) as unknown as WebViewNavigationEvent;
const errorEvent = (nativeEvent: object) =>
  ({ nativeEvent }) as unknown as WebViewErrorEvent;
const request = (url: string, isTopFrame = true) =>
  ({ url, isTopFrame }) as unknown as ShouldStartLoadRequest;
const openWindow = (targetUrl?: string) =>
  ({ nativeEvent: { targetUrl } }) as unknown as WebViewOpenWindowEvent;
const childMessage = (t: Test, data: unknown) =>
  t.viewModel().handleChildWebViewMessage(webViewMessage(SITE, data));
const mainMessage = (t: Test, url: string, data: unknown) =>
  t.viewModel().handleWebViewMessage(webViewMessage(url, data));

describe("WelcomeScreenLogic child web view: open and close", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("opens the child from the main web view message, mounts it after one frame and loads the runtime", async () => {
    const t = await setup();
    const initialState = { ...t.logic.state };
    const dashboardUrl = initialState.currentWebViewUrl ?? "";
    mainMessage(t, dashboardUrl, {
      type: MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE,
      url: SITE,
      savedUrl: "https://example.com/saved",
      selectorId: "sel-1",
    });
    await t.flush();
    const openedState = {
      ...initialState,
      loadContentScriptState: "running",
      childWebViewState: {
        url: SITE,
        openedUrl: SITE,
        savedUrl: "https://example.com/saved",
        selectorId: "sel-1",
        openedAt: Date.now(),
        reloadKey: 0,
        internalNavigationRecoveryCount: 0,
        navigationState: null,
        error: null,
        isLoading: true,
        isRuntimeReady: false,
      },
    };
    expect(t.logic.state).toEqual(openedState);

    await vi.advanceTimersByTimeAsync(50);
    expect(t.logic.state).toEqual({
      ...openedState,
      loadContentScriptState: "success",
      shouldMountChildWebView: true,
      mobileContentScriptSource: SOURCE,
      mobileContentScriptSourceKey: expect.any(String),
      mobileContentScriptManifestRuntimeVersion: "runtime-1",
    });
    expect(t.fetch).toHaveBeenCalledWith(
      `${MEMEX}/sidebar-runtime/manifest.json`,
      {
        cache: "no-store",
      },
    );
    await t.logic.cleanup();
  });

  it("ignores the open URL message from an untrusted origin", async () => {
    const t = await setup();
    const initialState = { ...t.logic.state };
    mainMessage(t, "https://evil.example/page", {
      type: MOBILE_BROWSER_OPEN_URL_MESSAGE_TYPE,
      url: SITE,
    });
    await t.flush();
    expect(t.logic.state).toEqual(initialState);
    await t.logic.cleanup();
  });

  it("opens a Memex page in the main web view and keeps the child closed", async () => {
    const t = await setup();
    const initialState = { ...t.logic.state };
    t.logic.operations.openUrlInChildWebView(`${MEMEX}/settings`);
    await t.flush();
    expect(t.logic.state).toEqual({
      ...initialState,
      sharedSavePage: null,
      currentWebViewUrl: `${MEMEX}/settings`,
      isMainWebViewLoading: true,
      isWebViewLoaded: false,
    });
    await t.logic.cleanup();
  });

  it("opens a new page over an open child and unmounts the old web view", async () => {
    const t = await setup();
    t.logic.operations.openUrlInChildWebView(SITE);
    await vi.advanceTimersByTimeAsync(50);
    expect(t.logic.state.shouldMountChildWebView).toBe(true);
    vi.setSystemTime(new Date("2026-01-01T00:01:00Z"));
    t.logic.operations.openUrlInChildWebView("https://other.example/b");
    expect(t.logic.state.shouldMountChildWebView).toBe(false);
    expect(t.logic.state.childWebViewState).toEqual({
      url: "https://other.example/b",
      openedUrl: "https://other.example/b",
      openedAt: Date.now(),
      reloadKey: 0,
      internalNavigationRecoveryCount: 0,
      navigationState: null,
      error: null,
      isLoading: true,
      isRuntimeReady: false,
    });
    await vi.advanceTimersByTimeAsync(50);
    expect(t.logic.state.shouldMountChildWebView).toBe(true);
    await t.logic.cleanup();
  });

  it("does not mount the child when it closes or the Logic cleans up before the frame", async () => {
    const t = await setup();
    t.logic.operations.openUrlInChildWebView(SITE);
    await t.flush();
    t.logic.operations.closeChildWebView();
    await vi.advanceTimersByTimeAsync(50);
    expect(t.logic.state.shouldMountChildWebView).toBe(false);

    t.logic.operations.openUrlInChildWebView(SITE);
    await t.flush();
    await t.logic.cleanup();
    await vi.advanceTimersByTimeAsync(50);
    expect(t.logic.state.shouldMountChildWebView).toBe(false);
  });

  it("closes the child, resets its state and releases the runtime source", async () => {
    const t = await setup();
    const initialState = { ...t.logic.state };
    t.logic.operations.openUrlInChildWebView(SITE);
    await vi.advanceTimersByTimeAsync(50);
    expect(t.logic.state.mobileContentScriptSource).toBe(SOURCE);

    t.logic.operations.closeChildWebView();
    await t.settle();
    expect(t.logic.state).toEqual({
      ...initialState,
      loadContentScriptState: "success",
      mobileContentScriptManifestRuntimeVersion: "runtime-1",
    });
    await t.logic.cleanup();
  });

  it("shows the page after its first load ends, or when the runtime is ready first", async () => {
    const t = await setup();
    t.logic.operations.openUrlInChildWebView(SITE);
    await t.flush();
    expect(t.logic.state.childWebViewState?.isPageRevealed).toBeUndefined();
    t.viewModel().handleChildWebViewLoadEnd(loadEvent(SITE));
    await t.flush();
    expect(t.logic.state.childWebViewState?.isPageRevealed).toBe(true);

    t.logic.operations.openUrlInChildWebView("https://other.example/b");
    await t.flush();
    expect(t.logic.state.childWebViewState?.isPageRevealed).toBeUndefined();
    childMessage(t, { type: MOBILE_CONTENT_SCRIPT_UI_READY_MESSAGE_TYPE });
    await t.flush();
    expect(t.logic.state.childWebViewState).toMatchObject({
      isLoading: true,
      isRuntimeReady: true,
      isPageRevealed: true,
    });
    await t.logic.cleanup();
  });
});

describe("WelcomeScreenLogic child web view: navigation and load", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("records the navigation state and tells the page, with back available to the dashboard", async () => {
    const t = await setup();
    t.logic.operations.openUrlInChildWebView(SITE);
    await t.flush();
    const url = `${SITE}/next`;
    t.viewModel().handleChildNavigationStateChange(
      navState(url, { title: "Next" }),
    );
    const message = {
      type: "MEMEX_MOBILE_BROWSER_NAVIGATION_STATE",
      url,
      canGoBack: false,
      canGoForward: false,
    };
    expect(t.logic.state.childWebViewState?.navigationState).toEqual(message);
    expect(t.child()).toHaveLength(1);
    expect(t.scriptsFor("child")[0]).toContain(
      JSON.stringify({ ...message, canGoBack: true }),
    );
    await t.logic.cleanup();
  });

  it("closes the child when it navigates to the dashboard", async () => {
    const t = await setup();
    t.logic.operations.openUrlInChildWebView(SITE);
    await t.flush();
    t.viewModel().handleChildNavigationStateChange(
      navState(`${MEMEX}/dashboard`),
    );
    expect(t.logic.state.childWebViewState).toBeNull();
    expect(t.child()).toEqual([]);
    await t.logic.cleanup();
  });

  it("starts a load: clears the error and runtime flag, and keeps the document ready state", async () => {
    const t = await setup();
    t.logic.operations.openUrlInChildWebView(SITE);
    t.viewModel().handleChildWebViewError(
      errorEvent({ code: -1, url: SITE, description: "" }),
    );
    t.viewModel().handleChildWebViewLoadEnd(loadEvent(SITE));
    t.viewModel().handleChildWebViewLoadStart(loadEvent(`${SITE}/2`));
    expect(t.logic.state.childWebViewState).toMatchObject({
      error: null,
      isLoading: true,
      isRuntimeReady: false,
    });
    await t.logic.cleanup();
  });

  it("ends a load: stores the state, removes the loading overlay and waits for the runtime on websites", async () => {
    const t = await setup();
    t.logic.operations.openUrlInChildWebView(SITE);
    await t.flush();
    t.viewModel().handleChildWebViewLoadEnd(
      loadEvent(SITE, { title: "Title", canGoBack: true }),
    );
    const message = {
      type: "MEMEX_MOBILE_BROWSER_NAVIGATION_STATE",
      url: SITE,
      canGoBack: true,
      canGoForward: false,
    };
    expect(t.logic.state.childWebViewState).toMatchObject({
      navigationState: message,
      isLoading: false,
      isRuntimeReady: false,
    });
    expect(t.scriptsFor("child")).toHaveLength(2);
    expect(t.scriptsFor("child")[1]).toContain(JSON.stringify(message));
    t.viewModel().handleChildWebViewLoadEnd(loadEvent("about:blank"));
    expect(t.logic.state.childWebViewState?.isRuntimeReady).toBe(true);
    await t.logic.cleanup();
  });

  it("reloads an X page that navigates to an internal URL, at most twice, then stops loading", async () => {
    const t = await setup();
    const x = "https://x.com/user/status/1";
    t.logic.operations.openUrlInChildWebView(x);
    await t.flush();
    const handlers = t.viewModel();
    handlers.handleChildNavigationStateChange(navState(`${x}?a=1`));
    for (const handle of [
      () => handlers.handleChildWebViewLoadStart(loadEvent("about:blank")),
      () => handlers.handleChildNavigationStateChange(navState("about:blank")),
      () => handlers.handleChildWebViewLoadEnd(loadEvent("about:blank")),
    ]) {
      handle();
    }
    expect(t.logic.state.childWebViewState).toMatchObject({
      url: x,
      reloadKey: 2,
      internalNavigationRecoveryCount: 2,
      isLoading: false,
    });
    expect(t.logic.state.childDocumentReadyState).toBeNull();
    await t.logic.cleanup();
  });

  it("leaves an internal URL alone on a website that is not X", async () => {
    const t = await setup();
    t.logic.operations.openUrlInChildWebView(SITE);
    await t.flush();
    t.viewModel().handleChildWebViewLoadStart(loadEvent("about:blank"));
    expect(t.logic.state.childWebViewState).toMatchObject({
      reloadKey: 0,
      internalNavigationRecoveryCount: 0,
      isLoading: true,
    });
    await t.logic.cleanup();
  });

  it("decides which child navigations start", async () => {
    const t = await setup();
    t.logic.operations.openUrlInChildWebView(SITE);
    await t.flush();
    const { handleChildShouldStartLoad } = t.viewModel();
    expect(handleChildShouldStartLoad(request("https://other.example/x"))).toBe(
      true,
    );
    expect(
      handleChildShouldStartLoad(request("https://other.example/x", false)),
    ).toBe(true);
    expect(handleChildShouldStartLoad(request("mailto:a@example.com"))).toBe(
      false,
    );
    expect(
      handleChildShouldStartLoad(request("intent://open#Intent;end")),
    ).toBe(false);
    expect(handleChildShouldStartLoad(request("about:blank", false))).toBe(
      true,
    );
    expect(handleChildShouldStartLoad(request("about:blank"))).toBe(false);
    expect(t.logic.state.childWebViewState?.url).toBe(SITE);
    await t.logic.cleanup();
  });

  it("blocks Memex pages in a child frame, and sends a top-level Memex page to the main web view", async () => {
    const t = await setup();
    t.logic.operations.openUrlInChildWebView(SITE);
    await t.flush();
    const { handleChildShouldStartLoad } = t.viewModel();
    expect(
      handleChildShouldStartLoad(request(`${MEMEX}/settings`, false)),
    ).toBe(false);
    expect(t.logic.state.childWebViewState).not.toBeNull();

    const sessionUrl = `${MEMEX}/settings#access_token=a&refresh_token=b`;
    expect(handleChildShouldStartLoad(request(sessionUrl))).toBe(false);
    expect(t.logic.state.childWebViewState).toBeNull();
    expect(t.logic.state.currentWebViewUrl).toBe(`${MEMEX}/settings`);
    await t.logic.cleanup();
  });

  it("closes the child for a viewer link, and returns to the dashboard for a dashboard link", async () => {
    const t = await setup();
    const dashboardUrl = t.logic.state.currentWebViewUrl;
    t.logic.operations.openUrlInChildWebView(SITE);
    await t.flush();
    expect(t.viewModel().handleChildShouldStartLoad(request(VIEWER))).toBe(
      false,
    );
    expect(t.logic.state.childWebViewState).toBeNull();
    expect(t.logic.state.currentWebViewUrl).toBe(VIEWER);

    t.logic.operations.openUrlInMainWebView(`${MEMEX}/settings`);
    t.logic.operations.openUrlInChildWebView(SITE);
    t.viewModel().handleChildShouldStartLoad(request(`${MEMEX}/dashboard`));
    expect(t.logic.state.childWebViewState).toBeNull();
    expect(t.logic.state.currentWebViewUrl).toBe(dashboardUrl);
    await t.logic.cleanup();
  });

  it("opens a window request in the child, a viewer link in the main web view, and ignores the rest", async () => {
    const t = await setup();
    const { handleChildOpenWindow } = t.viewModel();
    handleChildOpenWindow(openWindow(undefined));
    handleChildOpenWindow(openWindow("mailto:a@example.com"));
    expect(t.logic.state.childWebViewState).toBeNull();

    handleChildOpenWindow(openWindow(SITE));
    expect(t.logic.state.childWebViewState?.url).toBe(SITE);
    handleChildOpenWindow(openWindow(VIEWER));
    expect(t.logic.state.childWebViewState).toBeNull();
    expect(t.logic.state.currentWebViewUrl).toBe(VIEWER);
    await t.logic.cleanup();
  });

  it("handles a back request: false without a child, go back in the page, close at the opened page", async () => {
    const t = await setup();
    const { handleChildBackNavigationRequest } = t.viewModel();
    expect(handleChildBackNavigationRequest()).toBe(false);

    t.logic.operations.openUrlInChildWebView(SITE);
    t.viewModel().handleChildNavigationStateChange(
      navState(`${SITE}/two`, { canGoBack: true }),
    );
    expect(handleChildBackNavigationRequest()).toBe(true);
    expect(t.child().map((call) => call.method)).toEqual([
      "injectJavaScript",
      "goBack",
    ]);
    expect(t.logic.state.childWebViewState).not.toBeNull();

    t.viewModel().handleChildNavigationStateChange(
      navState(SITE, { canGoBack: true }),
    );
    expect(handleChildBackNavigationRequest()).toBe(true);
    expect(t.logic.state.childWebViewState).toBeNull();
    await t.logic.cleanup();
  });

  it("closes a saved page on back and opens the dashboard when the main web view left it", async () => {
    const t = await setup();
    t.logic.operations.openUrlInChildWebView(SITE, {
      savedUrl: "https://example.com/s",
    });
    t.logic.operations.openUrlInMainWebView(`${MEMEX}/settings`);
    t.viewModel().handleChildNavigationStateChange(
      navState(`${SITE}/two`, { canGoBack: true }),
    );
    expect(t.viewModel().handleChildBackNavigationRequest()).toBe(true);
    expect(t.logic.state.childWebViewState).toBeNull();
    expect(t.logic.state.currentWebViewUrl).toContain("/dashboard");
    expect(t.child().some((call) => call.method === "goBack")).toBe(false);
    await t.logic.cleanup();
  });
});
