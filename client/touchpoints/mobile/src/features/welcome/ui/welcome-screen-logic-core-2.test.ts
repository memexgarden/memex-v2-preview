import type { WebViewNavigationEvent } from "react-native-webview/lib/WebViewTypes";
import {
  MOBILE_IMAGE_FULLSCREEN_REQUEST_MESSAGE_TYPE,
  MOBILE_SHELL_COLOR_THEME_SYNC_MESSAGE_TYPE,
} from "@app/common/features/mobile-browser/mobile-browser-messages";
import {
  assertNoUnexpectedConsoleCalls,
  installExpectedConsoleCallTracker,
  installGlobalConsoleSuppression,
  resetExpectedConsoleTestState,
  type ExpectedConsoleCallTracker,
} from "@app/common/features/testing/expected-console";
import { setupMobileAppTest } from "~/features/testing/setup";
import {
  setupWelcomeScreenTest,
  webViewMessage,
} from "./welcome-screen-test-setup";

type WelcomeTest = Awaited<ReturnType<typeof setupWelcomeScreenTest>>;

const ORIGIN = "http://127.0.0.1:3000";
const MAIN_URL = `${ORIGIN}/dashboard`;
const THEME_SYNC_EVENT = `"type":"${MOBILE_SHELL_COLOR_THEME_SYNC_MESSAGE_TYPE}"`;

const started: WelcomeTest[] = [];
let consoleTracker: ExpectedConsoleCallTracker;

const start = async (
  options?: Parameters<typeof setupWelcomeScreenTest>[0],
) => {
  const t = await setupWelcomeScreenTest(options);
  started.push(t);
  return t;
};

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
  }) as unknown as WebViewNavigationEvent;

const withTheme = (
  t: Pick<WelcomeTest, "app">,
  colorTheme: "light" | "dark",
  colorThemePreference: "light" | "dark" | "system",
) => ({
  globalState: { ...t.app.globalLogic.state, colorTheme, colorThemePreference },
});

/** Start inputs with a theme, built from a throwaway app for its global state. */
const themed = async (
  colorTheme: "light" | "dark",
  colorThemePreference: "light" | "dark" | "system",
) =>
  withTheme(
    { app: await setupMobileAppTest({}) },
    colorTheme,
    colorThemePreference,
  );

const themeScripts = (t: WelcomeTest) =>
  (["main", "child", "auth", "sidebar"] as const).map((surface) =>
    t.scriptsFor(surface).filter((script) => script.includes(THEME_SYNC_EVENT)),
  );

beforeEach(() => {
  installGlobalConsoleSuppression();
  resetExpectedConsoleTestState();
  consoleTracker = installExpectedConsoleCallTracker([
    {
      id: "launch-diagnostic",
      method: "warn",
      messageStartsWith: "[mobile-launch-diagnostic]",
      minCalls: 0,
    },
    {
      id: "share-startup",
      method: "log",
      messageStartsWith: "[mobile-share-startup]",
      minCalls: 0,
    },
  ]);
});

afterEach(async () => {
  for (const t of started.splice(0)) {
    await t.logic.cleanup();
  }
  consoleTracker.restore();
  vi.useRealTimers();
  vi.restoreAllMocks();
  assertNoUnexpectedConsoleCalls();
});

describe("WelcomeScreenLogic input changes", () => {
  it("sends the new bottom inset to the main and sidebar views only", async () => {
    const t = await start();

    t.logic.receiveInputs(t.nextInputs({ nativeBottomSafeAreaInset: 24 }));

    const main = t.scriptsFor("main");
    expect(main).toHaveLength(1);
    expect(main[0]).toContain(`location.origin === "${ORIGIN}"`);
    expect(main[0]).toContain(`"24px"`);
    expect(t.scriptsFor("sidebar")).toEqual(main);
    expect(t.scriptsFor("child")).toEqual([]);
    expect(t.scriptsFor("auth")).toEqual([]);
    expect(t.webViewCalls.map((call) => call.surface)).toEqual([
      "main",
      "sidebar",
    ]);
  });

  it("does not resend the bottom inset when it is unchanged", async () => {
    const t = await start({ inputs: { nativeBottomSafeAreaInset: 24 } });

    t.logic.receiveInputs(
      t.nextInputs({
        nativeBottomSafeAreaInset: 24,
        windowDimensions: { width: 400, height: 844, scale: 3, fontScale: 1 },
      }),
    );
    await t.flush();

    expect(t.webViewCalls).toEqual([]);
  });

  it("sends the theme to main, child and sidebar when the system theme changes", async () => {
    const t = await start({ inputs: await themed("light", "system") });
    expect(t.scriptsFor("main")).toHaveLength(1);
    expect(t.scriptsFor("main")[0]).toContain(`"colorTheme":"light"`);
    t.webViewCalls.length = 0;

    t.logic.receiveInputs(t.nextInputs(withTheme(t, "dark", "system")));
    await t.flush();

    const [darkMain] = t.scriptsFor("main");
    expect(darkMain).toContain(`"colorTheme":"dark"`);
    expect(t.scriptsFor("child")).toEqual([darkMain]);
    expect(t.scriptsFor("sidebar")).toEqual([darkMain]);
    expect(t.scriptsFor("auth")).toEqual([]);
  });

  it("sends no theme script when the preference is not system", async () => {
    const t = await start();

    t.logic.receiveInputs(t.nextInputs(withTheme(t, "dark", "dark")));
    await t.flush();

    expect(t.webViewCalls).toEqual([]);
  });

  it("runs the theme reaction when the preference changes to system", async () => {
    const t = await start({
      inputs: await themed("dark", "dark"),
    });
    expect(t.webViewCalls).toEqual([]);

    t.logic.receiveInputs(t.nextInputs(withTheme(t, "dark", "system")));
    await t.flush();

    expect(themeScripts(t).map((scripts) => scripts.length)).toEqual([
      1, 1, 0, 1,
    ]);
  });

  it("runs the reactions once for a burst and ends on the settled value", async () => {
    const t = await start({ inputs: await themed("light", "system") });
    t.webViewCalls.length = 0;
    t.logic.receiveInputs(t.nextInputs(withTheme(t, "dark", "system")));
    t.logic.receiveInputs(t.nextInputs(withTheme(t, "light", "system")));
    await t.flush();
    expect(t.webViewCalls).toEqual([]);

    t.logic.receiveInputs(t.nextInputs(withTheme(t, "dark", "system")));
    t.logic.receiveInputs(t.nextInputs(withTheme(t, "light", "dark")));
    t.logic.receiveInputs(t.nextInputs(withTheme(t, "dark", "system")));
    await t.flush();

    expect(themeScripts(t).map((scripts) => scripts.length)).toEqual([
      1, 1, 0, 1,
    ]);
  });

  it("does not resend the theme for an unrelated state or input change", async () => {
    const t = await start({
      inputs: await themed("dark", "system"),
    });
    t.webViewCalls.length = 0;

    t.logic.operations.handleImageFullscreenRequest({
      type: MOBILE_IMAGE_FULLSCREEN_REQUEST_MESSAGE_TYPE,
      url: "https://images.example/cat.png",
    });
    t.logic.receiveInputs(
      t.nextInputs({
        windowDimensions: { width: 400, height: 844, scale: 3, fontScale: 1 },
      }),
    );
    await t.flush();

    expect(t.webViewCalls).toEqual([]);
  });

  it("sends the current theme from the view model handler when the preference is system", async () => {
    const t = await start({
      inputs: await themed("dark", "system"),
    });
    t.webViewCalls.length = 0;

    t.viewModel().syncShellThemeToWebViews();

    expect(themeScripts(t).map((scripts) => scripts.length)).toEqual([
      1, 1, 0, 1,
    ]);
  });

  it("starts the share handling when the share inputs change", async () => {
    const t = await start();
    const initialState = { ...t.logic.state };

    t.logic.receiveInputs(
      t.nextInputs({
        hasShareIntent: true,
        shareIntent: {
          files: null,
          text: null,
          webUrl: "https://example.com/shared",
          type: "weburl",
          meta: null,
        },
        searchParams: { dataUrl: "memexShareKey" },
      }),
    );
    await t.flush();

    expect(t.resetShareIntent).toHaveBeenCalledTimes(1);
    expect(t.logic.state).toMatchObject({
      pendingSharedSaveUrl: "https://example.com/shared",
      childWebViewState: { openedUrl: "https://example.com/shared" },
    });
    expect(t.logic.state.pendingSharedSaveUrl).not.toBe(
      initialState.pendingSharedSaveUrl,
    );
  });
});

describe("WelcomeScreenLogic initial presentation", () => {
  it("calls onInitialPresentationReady once when the main web view stops loading", async () => {
    const t = await start();
    const viewModel = t.viewModel();

    expect(t.onInitialPresentationReady).not.toHaveBeenCalled();

    viewModel.handleWebViewLoadEnd(loadEnd("https://other.example/"));
    await t.flush();

    expect(t.logic.state.isMainWebViewLoading).toBe(false);
    expect(t.onInitialPresentationReady).toHaveBeenCalledTimes(1);

    viewModel.handleWebViewLoadEnd(loadEnd("https://other.example/two"));
    await t.flush();

    expect(t.onInitialPresentationReady).toHaveBeenCalledTimes(1);
  });

  it("waits for the fallback timeout when a Memex page loaded", async () => {
    vi.useFakeTimers();
    const t = await start();

    t.viewModel().handleWebViewLoadEnd(loadEnd(MAIN_URL));
    await t.flush();

    expect(t.logic.state.isWebViewLoaded).toBe(true);
    expect(t.logic.state.isMainWebViewLoading).toBe(true);
    expect(t.onInitialPresentationReady).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(5_000);
    await t.flush();

    expect(t.logic.state.isMainWebViewLoading).toBe(false);
    expect(t.onInitialPresentationReady).toHaveBeenCalledTimes(1);
  });
});

describe("WelcomeScreenLogic view model", () => {
  it("returns the values for a plain start", async () => {
    const t = await start();
    const viewModel = t.viewModel();
    const iPhoneAgent = expect.stringContaining("iPhone");

    expect(viewModel).toMatchObject({
      authWebViewState: null,
      childInjectedJavaScriptBeforeContentLoaded: "",
      childWebViewState: null,
      childWebViewRuntimeKey: undefined,
      childWebViewUserAgent: iPhoneAgent,
      mainWebViewUserAgent: iPhoneAgent,
      sidebarWebViewUserAgent: iPhoneAgent,
      currentWebViewUrl: t.logic.state.currentWebViewUrl,
      sidebarViewUrl: `${ORIGIN}/mobile-sidebar/?mobileApp=1&mobilePlatform=ios`,
      hasChildWebViewState: false,
      imageFullscreenState: null,
      isIosPlatform: true,
      isMainWebViewLoading: true,
      mainWebViewError: null,
      defaultInstanceHost: null,
      mobileActionSidebarVisible: true,
      mobileShellBackground: "#ffffff",
      mobileShellColorTheme: "light",
      mobileShellColorThemePreference: "light",
      mobileShellStatusBarStyle: "dark",
      oauthOverlayState: null,
      isOutOfCreditsSaveFailure: false,
      safeAreaEdges: ["top", "left", "right"],
      saveFailureButtonBackground: "#262626",
      saveUrlRequestFailureState: null,
      saveUrlSentPillState: null,
    });
    expect(viewModel.webViewInjectedJavaScriptBeforeContentLoaded).toContain(
      `location.origin === "${ORIGIN}"`,
    );
    expect(viewModel.webViewInjectedJavaScriptBeforeContentLoaded).toContain(
      `const initialColorTheme = "light";`,
    );
    expect(viewModel.webViewInjectedJavaScriptBeforeContentLoaded).toContain(
      `const initialBackgroundColor = "#ffffff";`,
    );
    expect(viewModel.sidebarInjectedJavaScriptBeforeContentLoaded).toContain(
      `location.origin === "${ORIGIN}"`,
    );
    expect(viewModel.sidebarInjectedJavaScriptBeforeContentLoaded).toContain(
      "__memexSidebarRuntimeForceDesktopLayout = false",
    );
    expect(
      viewModel.sidebarInjectedJavaScriptBeforeContentLoaded,
    ).not.toContain("initialColorTheme");
    expect(viewModel.failedPageOpenTarget).toEqual({ label: "Safari" });
  });

  it("puts the theme and the bottom inset into the injected scripts", async () => {
    const t = await start({
      inputs: {
        ...(await themed("dark", "dark")),
        nativeBottomSafeAreaInset: 24,
      },
    });
    const viewModel = t.viewModel();

    expect(viewModel.mobileShellStatusBarStyle).toBe("light");
    expect(viewModel.mobileShellColorTheme).toBe("dark");
    expect(viewModel.webViewInjectedJavaScriptBeforeContentLoaded).toContain(
      `const initialColorTheme = "dark";`,
    );
    expect(viewModel.webViewInjectedJavaScriptBeforeContentLoaded).toContain(
      `"24px"`,
    );
    expect(viewModel.sidebarInjectedJavaScriptBeforeContentLoaded).toContain(
      `"24px"`,
    );
  });

  it("drops the user agents and the bottom edge on a native desktop host", async () => {
    const t = await start({ initialize: false });
    vi.spyOn(
      t.app.services.nativeHostEnvironment,
      "isNativeDesktopHost",
    ).mockReturnValue(true);
    await t.logic.initialize();

    const viewModel = t.viewModel();

    expect(viewModel.mainWebViewUserAgent).toBeUndefined();
    expect(viewModel.childWebViewUserAgent).toBeUndefined();
    expect(viewModel.sidebarWebViewUserAgent).toBeUndefined();
    expect(viewModel.safeAreaEdges).toEqual(["left", "right"]);
    expect(viewModel.sidebarInjectedJavaScriptBeforeContentLoaded).toContain(
      "__memexSidebarRuntimeForceDesktopLayout = true",
    );
  });

  it("keeps the identity of every handler across calls and state changes", async () => {
    const t = await start();
    const first = t.viewModel();
    const second = t.viewModel();
    const handlerNames = Object.entries(first)
      .filter(([, value]) => typeof value === "function")
      .map(([name]) => name)
      .sort();

    expect(handlerNames).toEqual(
      [
        "closeAuthWebView",
        "closeImageFullscreen",
        "handleAuthShouldStartLoad",
        "handleAuthWebViewMessage",
        "handleAuthWebViewNavigationStateChange",
        "handleAuthWebViewOpenWindow",
        "handleChildBackNavigationRequest",
        "handleChildNavigationStateChange",
        "handleChildOpenWindow",
        "handleChildShouldStartLoad",
        "handleChildWebViewError",
        "handleChildWebViewHttpError",
        "handleChildWebViewLoadEnd",
        "handleChildWebViewLoadStart",
        "handleChildWebViewMessage",
        "handleChildWebViewRenderProcessGone",
        "handleMainWebViewError",
        "handleMainWebViewHttpError",
        "handleMainWebViewRenderProcessGone",
        "handleNavigationStateChange",
        "handleOAuthOverlayClose",
        "handleOAuthOverlayError",
        "handleOAuthOverlayShouldStartLoad",
        "handleOpenWindow",
        "handleSaveFeedbackOpenSupport",
        "handleSaveFeedbackTopUpCredits",
        "handleSavePageReturnToSourceApp",
        "handleShouldStartLoad",
        "handleSidebarNavigationStateChange",
        "handleSidebarOpenWindow",
        "handleSidebarShouldStartLoad",
        "handleSidebarWebViewLoadStart",
        "handleSidebarWebViewMessage",
        "handleSidebarWebViewRenderProcessGone",
        "handleWebViewLoadEnd",
        "handleWebViewMessage",
        "openFailedPageInBrowser",
        "retryFailedSaveUrlRequest",
        "returnToDashboardFromSaveFailure",
        "returnToDashboardFromSaveOverlay",
        "returnToDefaultInstance",
        "syncShellThemeToWebViews",
      ].sort(),
    );

    t.logic.operations.handleImageFullscreenRequest({
      type: MOBILE_IMAGE_FULLSCREEN_REQUEST_MESSAGE_TYPE,
      url: "https://images.example/cat.png",
    });
    t.viewModel().handleWebViewLoadEnd(loadEnd("https://other.example/"));
    t.logic.receiveInputs(t.nextInputs(withTheme(t, "dark", "system")));
    await t.flush();
    const third = t.viewModel();

    expect(third.imageFullscreenState).not.toBeNull();
    expect(third.isMainWebViewLoading).toBe(false);
    for (const name of handlerNames) {
      const key = name as keyof typeof first;
      expect(second[key], name).toBe(first[key]);
      expect(third[key], name).toBe(first[key]);
    }
  });

  it("gives the saved page screen the same functions as the operations", async () => {
    const t = await start();
    const savedPageMembers = [
      "canAnnotateSharedPage",
      "ensureDashboardInMainWebView",
      "getSavedPageContext",
      "openSavedPageReader",
      "resumeSaveQueue",
      "retryFailedSaveUrlRequest",
      "retryQueuedSave",
    ] as const;

    for (const name of savedPageMembers) {
      expect(typeof t.logic[name], name).toBe("function");
      expect(t.logic[name], name).toBe(t.logic.operations[name]);
    }
  });
});
