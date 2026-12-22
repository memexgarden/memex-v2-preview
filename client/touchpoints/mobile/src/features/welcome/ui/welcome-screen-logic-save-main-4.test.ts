import type {
  ShouldStartLoadRequest,
  WebViewNavigation,
  WebViewOpenWindowEvent,
} from "react-native-webview/lib/WebViewTypes";
import {
  MOBILE_BROWSER_NAVIGATION_COMMAND_MESSAGE_TYPE,
  MOBILE_BROWSER_NAVIGATION_STATE_MESSAGE_TYPE,
  MOBILE_DASHBOARD_BACK_REQUEST_MESSAGE_TYPE,
  MOBILE_DASHBOARD_BACK_STATE_MESSAGE_TYPE,
  MOBILE_OVERLAY_BACK_REQUEST_MESSAGE_TYPE,
  MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE,
} from "@app/common/features/mobile-browser/mobile-browser-bridge";
import {
  setupWelcomeScreenTest,
  webViewMessage,
} from "./welcome-screen-test-setup";

const ORIGIN = "http://127.0.0.1:3000";
const EXTERNAL_URL = "https://example.com/page";
const VIEWER_URL = `${ORIGIN}/viewer?id=1`;
const CHILD_URL = "https://example.com/article";

const navigation = (url: string, canGoBack = false) =>
  ({
    url,
    title: "",
    loading: false,
    canGoBack,
    canGoForward: false,
    lockIdentifier: 0,
  }) as unknown as WebViewNavigation;

const loadEnd = (url: string) =>
  ({
    nativeEvent: {
      url,
      title: "",
      loading: false,
      canGoBack: false,
      canGoForward: false,
      lockIdentifier: 0,
    },
  }) as unknown as Parameters<
    Awaited<
      ReturnType<typeof setupWelcomeScreenTest>
    >["logic"]["operations"]["handleWebViewLoadEnd"]
  >[0];

/** Starts the Logic with a spy that captures the hardware back listener. */
const setup = async () => {
  const unsubscribe = vi.fn();
  const listeners: (() => boolean)[] = [];
  const t = await setupWelcomeScreenTest({ initialize: false });
  const subscribe = vi
    .spyOn(t.app.services.nativeInteraction, "subscribeToHardwareBackPress")
    .mockImplementation((listener) => {
      listeners.push(listener);
      return unsubscribe;
    });
  await t.logic.initialize();
  await t.flush();
  const dashboardUrl = t.logic.state.currentWebViewUrl ?? "";
  const sendMain = (data: unknown, frameUrl = dashboardUrl) =>
    t.viewModel().handleWebViewMessage(webViewMessage(frameUrl, data));
  /** A Memex page that is not the dashboard opens in the main view and returns. */
  const openViewerInMainView = () =>
    t.viewModel().handleChildShouldStartLoad({
      url: VIEWER_URL,
      isTopFrame: true,
    } as unknown as ShouldStartLoadRequest);
  const openChildPage = () =>
    t.viewModel().handleOpenWindow({
      nativeEvent: { targetUrl: CHILD_URL },
    } as unknown as WebViewOpenWindowEvent);
  /** Navigation calls on the web views; scripts are read with `scriptsFor`. */
  const calls = () =>
    t.webViewCalls.filter((call) => call.method !== "injectJavaScript");
  return {
    t,
    subscribe,
    unsubscribe,
    listeners,
    dashboardUrl,
    sendMain,
    openViewerInMainView,
    openChildPage,
    calls,
    pressBack: () => listeners[0]!(),
  };
};

describe("WelcomeScreenLogic back navigation", () => {
  let current: Awaited<ReturnType<typeof setup>>;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(async () => {
    await current.t.logic.cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("subscribes to the hardware back button once and unsubscribes on cleanup", async () => {
    current = await setup();
    expect(current.subscribe).toHaveBeenCalledTimes(1);
    expect(current.unsubscribe).not.toHaveBeenCalled();

    await current.t.logic.cleanup();

    expect(current.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("leaves the back button to the system when there is nothing to go back to", async () => {
    current = await setup();
    const { t } = current;
    const before = { ...t.logic.state };

    expect(current.pressBack()).toBe(false);
    expect(t.logic.state).toEqual(before);
    expect(current.calls()).toEqual([]);
  });

  it("goes back in the main view when its history allows it", async () => {
    current = await setup();
    const { t } = current;
    t.viewModel().handleNavigationStateChange(navigation(EXTERNAL_URL, true));

    expect(current.pressBack()).toBe(true);

    expect(current.calls()).toEqual([
      { surface: "main", method: "goBack", args: [] },
    ]);
  });

  it("a navigation state message from a Memex page sets the history that back uses", async () => {
    current = await setup();
    const { t, sendMain } = current;
    sendMain({
      type: MOBILE_BROWSER_NAVIGATION_STATE_MESSAGE_TYPE,
      url: `${ORIGIN}/viewer?id=1`,
      canGoBack: true,
      canGoForward: false,
    });

    expect(current.pressBack()).toBe(true);
    expect(current.calls()).toEqual([
      { surface: "main", method: "goBack", args: [] },
    ]);

    // A message from another site changes nothing.
    sendMain(
      {
        type: MOBILE_BROWSER_NAVIGATION_STATE_MESSAGE_TYPE,
        url: EXTERNAL_URL,
        canGoBack: false,
        canGoForward: false,
      },
      "https://evil.example/",
    );
    expect(current.pressBack()).toBe(true);
  });

  describe("dashboard back state", () => {
    const dashboardBackState = (canConsumeBack: boolean) => ({
      type: MOBILE_DASHBOARD_BACK_STATE_MESSAGE_TYPE,
      canConsumeBack,
    });

    it("asks the dashboard to handle back while it reports it can", async () => {
      current = await setup();
      const { t, sendMain, dashboardUrl } = current;
      sendMain(dashboardBackState(true));
      // Back uses the report only once the main view's page is known.
      expect(current.pressBack()).toBe(false);
      t.viewModel().handleNavigationStateChange(navigation(dashboardUrl));

      expect(current.pressBack()).toBe(true);

      expect(current.calls()).toEqual([]);
      const [script, ...rest] = t.scriptsFor("main");
      expect(rest).toEqual([]);
      expect(script).toContain(MOBILE_DASHBOARD_BACK_REQUEST_MESSAGE_TYPE);

      sendMain(dashboardBackState(false));
      expect(current.pressBack()).toBe(false);
      expect(t.scriptsFor("main")).toHaveLength(1);
    });

    it("forgets the state when the main view leaves the dashboard", async () => {
      current = await setup();
      const { t, sendMain, dashboardUrl } = current;
      sendMain(dashboardBackState(true));
      t.viewModel().handleNavigationStateChange(
        navigation(`${ORIGIN}/viewer?id=1`),
      );
      t.viewModel().handleNavigationStateChange(navigation(dashboardUrl));

      expect(current.pressBack()).toBe(false);
      expect(t.scriptsFor("main")).toEqual([]);
    });

    it("ignores the state while the main view is not on the dashboard", async () => {
      current = await setup();
      const { t, sendMain, dashboardUrl } = current;
      current.openViewerInMainView();
      sendMain(dashboardBackState(true), VIEWER_URL);
      t.viewModel().handleNavigationStateChange(navigation(dashboardUrl));

      expect(current.pressBack()).toBe(false);
      expect(t.scriptsFor("main")).toEqual([]);
    });
  });

  describe("overlays", () => {
    const overlayState = (hasOpenOverlay: boolean) => ({
      type: MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE,
      hasOpenOverlay,
    });

    it("closes the open overlay of the main view before it navigates back", async () => {
      current = await setup();
      const { t, sendMain } = current;
      t.viewModel().handleNavigationStateChange(
        navigation(`${ORIGIN}/viewer?id=1`, true),
      );
      sendMain(overlayState(true));

      expect(current.pressBack()).toBe(true);

      expect(current.calls()).toEqual([]);
      expect(t.scriptsFor("main")[0]).toContain(
        MOBILE_OVERLAY_BACK_REQUEST_MESSAGE_TYPE,
      );

      sendMain(overlayState(false));
      expect(current.pressBack()).toBe(true);
      expect(current.calls().at(-1)).toEqual({
        surface: "main",
        method: "goBack",
        args: [],
      });
    });

    it("a new document starts without overlays", async () => {
      current = await setup();
      const { t, sendMain, dashboardUrl } = current;
      sendMain(overlayState(true));
      t.viewModel().handleWebViewLoadEnd(loadEnd(dashboardUrl));

      expect(current.pressBack()).toBe(false);
      expect(t.scriptsFor("main")).toEqual([]);
    });

    it("opening a page clears the overlay state of the main view", async () => {
      current = await setup();
      const { t, sendMain } = current;
      sendMain(overlayState(true));
      current.openViewerInMainView();

      // No overlay request: back leaves the page opened to return.
      expect(current.pressBack()).toBe(true);
      expect(t.scriptsFor("main")).toEqual([]);
      expect(t.logic.state.currentWebViewUrl).toBe(current.dashboardUrl);
    });
  });

  describe("returning to the dashboard", () => {
    it("opens the dashboard again from a page that was opened to return", async () => {
      current = await setup();
      const { t, dashboardUrl } = current;
      current.openViewerInMainView();
      expect(t.logic.state.currentWebViewUrl).toBe(VIEWER_URL);

      expect(current.pressBack()).toBe(true);

      expect(t.logic.state.currentWebViewUrl).toBe(dashboardUrl);
      expect(current.calls()).toEqual([]);
    });

    it("goes back inside that page first, and leaves it from its first page", async () => {
      current = await setup();
      const { t, dashboardUrl } = current;
      current.openViewerInMainView();
      t.viewModel().handleNavigationStateChange(
        navigation(`${ORIGIN}/viewer?id=2`, true),
      );

      expect(current.pressBack()).toBe(true);
      expect(current.calls()).toEqual([
        { surface: "main", method: "goBack", args: [] },
      ]);
      expect(t.logic.state.currentWebViewUrl).toBe(VIEWER_URL);

      t.viewModel().handleNavigationStateChange(navigation(VIEWER_URL, true));
      expect(current.pressBack()).toBe(true);
      expect(t.logic.state.currentWebViewUrl).toBe(dashboardUrl);
    });
  });

  describe("navigation commands", () => {
    const command = (name: "back" | "forward") => ({
      type: MOBILE_BROWSER_NAVIGATION_COMMAND_MESSAGE_TYPE,
      command: name,
    });

    it("back goes back in the main view and forward goes forward", async () => {
      current = await setup();
      const { t, sendMain } = current;
      t.viewModel().handleNavigationStateChange(
        navigation(`${ORIGIN}/viewer?id=1`, true),
      );
      sendMain(command("back"));
      sendMain(command("forward"));

      expect(current.calls()).toEqual([
        { surface: "main", method: "goBack", args: [] },
        { surface: "main", method: "goForward", args: [] },
      ]);
    });

    it("ignores a command while the main view shows another site", async () => {
      current = await setup();
      const { t, sendMain } = current;
      t.viewModel().handleNavigationStateChange(navigation(EXTERNAL_URL, true));
      sendMain(command("back"));
      sendMain(command("forward"));

      expect(current.calls()).toEqual([]);
    });

    it("back without history still reaches the web view once", async () => {
      current = await setup();
      const { t, sendMain } = current;
      sendMain(command("back"));

      expect(current.calls()).toEqual([
        { surface: "main", method: "goBack", args: [] },
      ]);
    });

    it("back asks the dashboard first when it can handle it", async () => {
      current = await setup();
      const { t, sendMain, dashboardUrl } = current;
      t.viewModel().handleNavigationStateChange(navigation(dashboardUrl));
      sendMain({
        type: MOBILE_DASHBOARD_BACK_STATE_MESSAGE_TYPE,
        canConsumeBack: true,
      });
      sendMain(command("back"));

      expect(current.calls()).toEqual([]);
      expect(t.scriptsFor("main")).toHaveLength(1);
    });
  });

  describe("with a page view open", () => {
    it("closes the page view and shows the dashboard", async () => {
      current = await setup();
      const { t, dashboardUrl } = current;
      current.openChildPage();
      expect(t.logic.state.childWebViewState).not.toBeNull();

      expect(current.pressBack()).toBe(true);

      expect(t.logic.state.childWebViewState).toBeNull();
      expect(t.logic.state.currentWebViewUrl).toBe(dashboardUrl);
      expect(current.calls()).toEqual([]);
    });

    it("goes back inside the page view first", async () => {
      current = await setup();
      const { t } = current;
      current.openChildPage();
      t.viewModel().handleChildNavigationStateChange(
        navigation(`${ORIGIN}/viewer?id=2`, true),
      );

      expect(current.pressBack()).toBe(true);

      expect(t.logic.state.childWebViewState).not.toBeNull();
      expect(current.calls()).toEqual([
        { surface: "child", method: "goBack", args: [] },
      ]);
    });

    it("sends the overlay back request to the page view, not to the main view", async () => {
      current = await setup();
      const { t, sendMain } = current;
      current.openChildPage();
      // A main view overlay does not count while the page view is on top.
      sendMain({
        type: MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE,
        hasOpenOverlay: true,
      });
      t.viewModel().handleChildWebViewMessage(
        webViewMessage(CHILD_URL, {
          type: MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE,
          hasOpenOverlay: true,
        }),
      );

      expect(current.pressBack()).toBe(true);

      expect(t.logic.state.childWebViewState).not.toBeNull();
      expect(t.scriptsFor("main")).toEqual([]);
      expect(t.scriptsFor("child")).toHaveLength(1);
      expect(t.scriptsFor("child")[0]).toContain(
        MOBILE_OVERLAY_BACK_REQUEST_MESSAGE_TYPE,
      );
    });
  });
});
