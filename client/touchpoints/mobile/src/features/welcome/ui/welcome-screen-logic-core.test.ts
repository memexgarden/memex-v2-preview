import type { WebViewNavigationEvent } from "react-native-webview/lib/WebViewTypes";
import {
  MOBILE_BROWSER_ACTION_SIDEBAR_VISIBILITY_MESSAGE_TYPE,
  MOBILE_IMAGE_FULLSCREEN_REQUEST_MESSAGE_TYPE,
  MOBILE_SHELL_COLOR_THEME_SYNC_MESSAGE_TYPE,
} from "@app/common/features/mobile-browser/types";
import {
  assertNoUnexpectedConsoleCalls,
  installExpectedConsoleCallTracker,
  installGlobalConsoleSuppression,
  resetExpectedConsoleTestState,
  type ExpectedConsoleCallTracker,
} from "@app/common/features/core/utils/expected-console";
import { setupMobileAppTest } from "~/features/core/tests/setup";
import {
  setupWelcomeScreenTest,
  webViewMessage,
} from "./test-welcome-screen-setup";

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

const sidebarMessage = (isVisible: boolean, reason?: "user-preference") =>
  webViewMessage(MAIN_URL, {
    type: MOBILE_BROWSER_ACTION_SIDEBAR_VISIBILITY_MESSAGE_TYPE,
    isVisible,
    reason,
  });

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

describe("WelcomeScreenLogic construction and initialize", () => {
  it("starts on the dashboard and loads the sidebar visibility on initialize", async () => {
    const t = await start({ initialize: false });
    const initialState = { ...t.logic.state };

    expect(t.logic.state).toEqual({
      ...initialState,
      currentWebViewUrl: `${MAIN_URL}?mobileApp=1&mobilePlatform=ios&mobileOauthCallbackUrl=memex%3A%2F%2Fauth%2Fcallback`,
      isMainWebViewLoading: true,
      isWebViewLoaded: false,
      mobileActionSidebarVisible: true,
      loadSidebarVisibilityState: "pristine",
      loadSidebarVisibilityError: null,
      childWebViewState: null,
      sharedSavePage: null,
    });

    await t.logic.initialize();

    expect(t.logic.state).toEqual({
      ...initialState,
      loadSidebarVisibilityState: "success",
    });
    expect(t.webViewCalls).toEqual([]);
    expect(t.onInitialPresentationReady).not.toHaveBeenCalled();
    expect(t.capturedErrors()).toEqual([]);
  });

  it("logs the launch diagnostic once with the launch values in development", async () => {
    const t = await start({ initialize: false });

    await t.logic.initialize();

    expect(consoleTracker.getCalls("launch-diagnostic")).toEqual([
      {
        method: "warn",
        args: [
          "[mobile-launch-diagnostic]",
          {
            currentAppUrl: null,
            routeDataUrl: undefined,
            hasShareIntent: false,
            initialSharedUrl: undefined,
            initialWebViewUrl: t.logic.state.currentWebViewUrl,
            initialChildWebViewUrl: undefined,
          },
        ],
      },
    ]);
  });

  it("skips the launch diagnostic outside development", async () => {
    const t = await start({ initialize: false });
    Object.assign(t.app.services.nativeRuntime, { isDevelopment: false });

    await t.logic.initialize();

    expect(consoleTracker.getCalls("launch-diagnostic")).toEqual([]);
    expect(t.logic.state.loadSidebarVisibilityState).toBe("success");
  });

  it("runs the first state reactions on initialize and sends the system theme to the three Memex views", async () => {
    const t = await start({ initialize: false });
    t.logic.receiveInputs(t.nextInputs(withTheme(t, "dark", "system")));
    await t.flush();

    expect(t.webViewCalls).toEqual([]);

    await t.logic.initialize();

    const themeScript = themeScripts(t)[0][0];
    expect(themeScript).toContain(`"colorTheme":"dark"`);
    expect(themeScript).toContain(`"colorThemePreference":"system"`);
    expect(t.scriptsFor("main")).toEqual([themeScript]);
    expect(t.scriptsFor("child")).toEqual([themeScript]);
    expect(t.scriptsFor("sidebar")).toEqual([themeScript]);
    expect(t.scriptsFor("auth")).toEqual([]);
    expect(t.webViewCalls.map((call) => call.surface)).toEqual([
      "main",
      "child",
      "sidebar",
    ]);
  });

  it("sends no theme script on initialize when the preference is not system", async () => {
    const t = await start({ inputs: await themed("dark", "dark") });

    expect(t.webViewCalls).toEqual([]);
  });
});

describe("WelcomeScreenLogic sidebar visibility load", () => {
  it("reads the stored visibility again after a restart", async () => {
    const t = await start({ initialize: false });
    await t.logic.initialize();
    const before = t.logic.state;
    await t.logic.cleanup();
    const visible = !before.mobileActionSidebarVisible;
    await t.app.background.welcome.setMobileActionSidebarVisibility(visible);

    await t.logic.initialize();
    await t.flush();

    expect(t.logic.state).toEqual({
      ...before,
      mobileActionSidebarVisible: visible,
    });
  });

  it("applies the stored visibility", async () => {
    const t = await start({ initialize: false });
    await t.app.background.welcome.setMobileActionSidebarVisibility(false);
    const initialState = { ...t.logic.state };

    await t.logic.initialize();

    expect(t.logic.state).toEqual({
      ...initialState,
      mobileActionSidebarVisible: false,
      loadSidebarVisibilityState: "success",
    });
    expect(t.viewModel().mobileActionSidebarVisible).toBe(false);
  });

  it("keeps the default when nothing is stored", async () => {
    const t = await start({ initialize: false });
    const read = vi.spyOn(
      t.app.background.welcome,
      "getMobileActionSidebarVisibility",
    );
    const initialState = { ...t.logic.state };

    await t.logic.initialize();

    expect(read).toHaveBeenCalledTimes(1);
    expect(t.logic.state).toEqual({
      ...initialState,
      loadSidebarVisibilityState: "success",
    });
  });

  it("records a failed load as an error state and reports it", async () => {
    const t = await start({ initialize: false });
    const failure = new Error("storage unavailable");
    vi.spyOn(
      t.app.background.welcome,
      "getMobileActionSidebarVisibility",
    ).mockRejectedValue(failure);
    const initialState = { ...t.logic.state };

    await t.logic.initialize();
    await t.flush();

    expect(t.logic.state).toEqual({
      ...initialState,
      loadSidebarVisibilityState: "error",
      loadSidebarVisibilityError: "storage unavailable",
    });
    expect(t.capturedErrors()).toEqual([failure]);
  });

  it("ignores a load that finishes after cleanup", async () => {
    const t = await start({ initialize: false });
    let resolveRead: (isVisible: boolean | null) => void = () => {};
    vi.spyOn(
      t.app.background.welcome,
      "getMobileActionSidebarVisibility",
    ).mockReturnValue(
      new Promise((resolve) => {
        resolveRead = resolve;
      }),
    );
    const initialState = { ...t.logic.state };

    await t.logic.initialize();
    expect(t.logic.state).toEqual({
      ...initialState,
      loadSidebarVisibilityState: "running",
    });
    await t.logic.cleanup();
    resolveRead(false);
    await t.flush();

    expect(t.logic.state).toEqual({
      ...initialState,
      loadSidebarVisibilityState: "running",
    });
  });

  it.each(["success", "failure"])(
    "ignores a previous sidebar read's %s after restart",
    async (outcome) => {
      const t = await start({ initialize: false });
      const welcome = t.app.background.welcome;
      const { asyncStorage } = t.app.storage;
      const sidebarKey = "memex-mobile-action-sidebar-visible-v1";
      await welcome.setMobileActionSidebarVisibility(true);
      const reached = Promise.withResolvers<string | null>();
      const release = Promise.withResolvers<void>();
      const getItem = asyncStorage.getItem.bind(asyncStorage);
      const read = vi
        .spyOn(asyncStorage, "getItem")
        .mockImplementation(async (key) => {
          if (key !== sidebarKey) return getItem(key);
          read.mockRestore();
          const value = await getItem(key);
          reached.resolve(value);
          await release.promise;
          return value;
        });
      await t.logic.initialize();
      expect(await reached.promise).toBe("true");
      await t.logic.cleanup();
      await welcome.setMobileActionSidebarVisibility(false);
      await t.logic.initialize();
      await t.flush();
      expect(t.logic.state.mobileActionSidebarVisible).toBe(false);
      expect(t.logic.state.loadSidebarVisibilityState).toBe("success");

      if (outcome === "success") release.resolve();
      else release.reject(new Error("storage unavailable"));
      await t.flush();

      expect(await asyncStorage.getItem(sidebarKey)).toBe("false");
      expect(t.logic.state.mobileActionSidebarVisible).toBe(false);
      expect(t.logic.state.loadSidebarVisibilityState).toBe("success");
      expect(t.capturedErrors()).toEqual([]);
    },
  );

  it("saves the user preference sent by the main web view", async () => {
    const t = await start();
    const write = vi.spyOn(
      t.app.background.welcome,
      "setMobileActionSidebarVisibility",
    );
    const initialState = { ...t.logic.state };

    t.viewModel().handleWebViewMessage(
      sidebarMessage(false, "user-preference"),
    );
    await t.flush();

    expect(t.logic.state).toEqual({
      ...initialState,
      mobileActionSidebarVisible: false,
    });
    expect(write.mock.calls).toEqual([[false]]);
    expect(
      await t.app.background.welcome.getMobileActionSidebarVisibility(),
    ).toBe(false);
  });

  it("ignores a visibility message without the user-preference reason", async () => {
    const t = await start();
    const write = vi.spyOn(
      t.app.background.welcome,
      "setMobileActionSidebarVisibility",
    );
    const initialState = { ...t.logic.state };

    t.viewModel().handleWebViewMessage(sidebarMessage(false));
    await t.flush();

    expect(t.logic.state).toEqual(initialState);
    expect(write).not.toHaveBeenCalled();
  });

  it("ignores a visibility message from another origin", async () => {
    const t = await start();
    const write = vi.spyOn(
      t.app.background.welcome,
      "setMobileActionSidebarVisibility",
    );
    const initialState = { ...t.logic.state };

    t.viewModel().handleWebViewMessage(
      webViewMessage("https://other.example/page", {
        type: MOBILE_BROWSER_ACTION_SIDEBAR_VISIBILITY_MESSAGE_TYPE,
        isVisible: false,
        reason: "user-preference",
      }),
    );
    await t.flush();

    expect(t.logic.state).toEqual(initialState);
    expect(write).not.toHaveBeenCalled();
  });

  it("keeps the new visibility and reports it when saving fails", async () => {
    const t = await start();
    const failure = new Error("disk full");
    vi.spyOn(
      t.app.background.welcome,
      "setMobileActionSidebarVisibility",
    ).mockRejectedValue(failure);
    const initialState = { ...t.logic.state };

    t.sendFromDashboard({
      type: MOBILE_BROWSER_ACTION_SIDEBAR_VISIBILITY_MESSAGE_TYPE,
      isVisible: false,
      reason: "user-preference",
    });
    await t.flush();

    expect(t.logic.state).toEqual({
      ...initialState,
      mobileActionSidebarVisible: false,
    });
    expect(t.capturedErrors()).toEqual([failure]);
  });

  it.each(["success", "failure"])(
    "finishes an accepted sidebar preference save's %s after teardown and restart",
    async (outcome) => {
      const t = await start();
      const { asyncStorage } = t.app.storage;
      const sidebarKey = "memex-mobile-action-sidebar-visible-v1";
      const reached = Promise.withResolvers<string>();
      const release = Promise.withResolvers<void>();
      const setItem = asyncStorage.setItem.bind(asyncStorage);
      const write = vi
        .spyOn(asyncStorage, "setItem")
        .mockImplementation(async (key, value) => {
          if (key !== sidebarKey) return setItem(key, value);
          write.mockRestore();
          reached.resolve(value);
          await release.promise;
          return setItem(key, value);
        });

      t.sendFromDashboard({
        type: MOBILE_BROWSER_ACTION_SIDEBAR_VISIBILITY_MESSAGE_TYPE,
        isVisible: false,
        reason: "user-preference",
      });
      expect(await reached.promise).toBe("false");
      await t.logic.cleanup();

      const failure = new Error("disk full");
      if (outcome === "success") release.resolve();
      else release.reject(failure);
      await t.flush();

      if (outcome === "success") {
        expect(await asyncStorage.getItem(sidebarKey)).toBe("false");
        expect(t.capturedErrors()).toEqual([]);
        await t.logic.initialize();
        await t.flush();
        expect(t.logic.state.mobileActionSidebarVisible).toBe(false);
        expect(t.logic.state.loadSidebarVisibilityState).toBe("success");
      } else {
        expect(await asyncStorage.getItem(sidebarKey)).toBeNull();
        expect(t.capturedErrors()).toEqual([failure]);
        await t.logic.initialize();
        await t.flush();
        expect(t.logic.state.loadSidebarVisibilityState).toBe("success");
      }
    },
  );
});

describe("WelcomeScreenLogic image fullscreen", () => {
  it("opens from a main web view request and closes with closeImageFullscreen", async () => {
    const t = await start();
    const initialState = { ...t.logic.state };

    t.viewModel().handleWebViewMessage(
      webViewMessage(MAIN_URL, {
        type: MOBILE_IMAGE_FULLSCREEN_REQUEST_MESSAGE_TYPE,
        url: "https://images.example/cat.png",
        altText: "A cat",
      }),
    );

    expect(t.logic.state).toEqual({
      ...initialState,
      imageFullscreenState: {
        url: "https://images.example/cat.png",
        altText: "A cat",
      },
    });
    expect(t.viewModel().imageFullscreenState).toEqual({
      url: "https://images.example/cat.png",
      altText: "A cat",
    });

    t.viewModel().closeImageFullscreen();

    expect(t.logic.state).toEqual(initialState);
  });

  it("ignores a request from another origin", async () => {
    const t = await start();
    const initialState = { ...t.logic.state };

    t.viewModel().handleWebViewMessage(
      webViewMessage("https://other.example/", {
        type: MOBILE_IMAGE_FULLSCREEN_REQUEST_MESSAGE_TYPE,
        url: "https://images.example/cat.png",
      }),
    );

    expect(t.logic.state).toEqual(initialState);
  });
});

describe("WelcomeScreenLogic cleanup and restart", () => {
  it("stops the fallback timer on cleanup", async () => {
    vi.useFakeTimers();
    const t = await start();
    t.viewModel().handleWebViewLoadEnd(loadEnd(MAIN_URL));
    const loadingState = { ...t.logic.state };

    await t.logic.cleanup();
    await vi.advanceTimersByTimeAsync(10_000);
    await t.flush();

    expect(t.logic.state).toEqual(loadingState);
    expect(t.logic.state.isMainWebViewLoading).toBe(true);
    expect(t.onInitialPresentationReady).not.toHaveBeenCalled();
  });

  it("stops the state reactions and ignores inputs after cleanup", async () => {
    const t = await start();
    await t.logic.cleanup();

    t.logic.receiveInputs(
      t.nextInputs({
        ...withTheme(t, "dark", "system"),
        nativeBottomSafeAreaInset: 30,
      }),
    );
    t.viewModel().handleWebViewLoadEnd(loadEnd("https://other.example/"));
    await t.flush();

    expect(t.webViewCalls).toEqual([]);
    expect(t.onInitialPresentationReady).not.toHaveBeenCalled();
  });

  it("drops a reaction that was queued before cleanup", async () => {
    const t = await start();

    t.logic.receiveInputs(t.nextInputs(withTheme(t, "dark", "system")));
    await t.logic.cleanup();
    await t.flush();

    expect(t.webViewCalls).toEqual([]);
  });

  it("runs the start-up reactions again after a restart but not the ready callback", async () => {
    const t = await start({
      inputs: await themed("dark", "system"),
    });
    const read = vi.spyOn(
      t.app.background.welcome,
      "getMobileActionSidebarVisibility",
    );
    t.viewModel().handleWebViewLoadEnd(loadEnd("https://other.example/"));
    await t.flush();
    expect(themeScripts(t).map((scripts) => scripts.length)).toEqual([
      1, 1, 0, 1,
    ]);
    expect(t.onInitialPresentationReady).toHaveBeenCalledTimes(1);
    expect(consoleTracker.getCalls("launch-diagnostic")).toHaveLength(1);
    const loadedState = { ...t.logic.state };

    await t.logic.cleanup();
    await t.logic.initialize();
    for (let tick = 0; tick < 10; tick++) {
      await t.flush();
    }

    expect(read).toHaveBeenCalledTimes(1);
    expect(t.logic.state).toEqual({
      ...loadedState,
      loadSidebarVisibilityState: "success",
    });
    expect(themeScripts(t).map((scripts) => scripts.length)).toEqual([
      2, 2, 0, 2,
    ]);
    expect(consoleTracker.getCalls("launch-diagnostic")).toHaveLength(2);
    expect(t.onInitialPresentationReady).toHaveBeenCalledTimes(1);

    t.logic.receiveInputs(t.nextInputs(withTheme(t, "light", "system")));
    await t.flush();

    expect(themeScripts(t).map((scripts) => scripts.length)).toEqual([
      3, 3, 0, 3,
    ]);
  });
});
