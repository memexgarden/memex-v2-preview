import { afterEach, describe, expect, it, vi } from "vitest";
import type { WebViewNavigation } from "react-native-webview";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import { createMobileShellColorThemeChangedMessage } from "@app/common/features/mobile-browser/utils/mobile-browser-messages";
import { MOBILE_VIBRATION_REQUEST_MESSAGE_TYPE } from "@app/common/features/mobile-browser/services/types";
import {
  MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE,
  MOBILE_CONTENT_SCRIPT_BRIDGE_READY_MESSAGE_TYPE,
  MOBILE_DASHBOARD_BACK_REQUEST_MESSAGE_TYPE,
  MOBILE_DASHBOARD_BACK_STATE_MESSAGE_TYPE,
  MOBILE_OVERLAY_BACK_REQUEST_MESSAGE_TYPE,
  MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE,
  MOBILE_BROWSER_OPEN_EXTERNAL_URL_MESSAGE_TYPE,
} from "@app/common/features/mobile-browser/types";
import { MOBILE_AUTH_SESSION_SYNC_MESSAGE_TYPE } from "@app/common/features/auth/utils/mobile-auth-session-bridge";
import { MOBILE_AUTH_STATE_SYNC_MESSAGE_TYPE } from "@app/common/features/auth/utils/mobile-auth-state-bridge";
import { buildMobileNativeBridgeDispatchScript } from "../utils/native-dispatch-scripts";
import {
  emptyShareIntent,
  setupWelcomeScreenTest,
  webViewMessage,
} from "./test-welcome-screen-setup";

type Setup = Awaited<ReturnType<typeof setupWelcomeScreenTest>>;

const ORIGIN = "http://127.0.0.1:3000";
const DASHBOARD = `${ORIGIN}/dashboard`;
const OTHER = "https://example.com/page";

const base64Url = (value: object) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
const session: AuthSessionPayload = {
  accessToken: `${base64Url({ alg: "none" })}.${base64Url({
    sub: "user-1",
    iss: "http://127.0.0.1:54321/auth/v1",
  })}.sig`,
  refreshToken: "refresh-1",
  expiresAt: null,
  tokenType: null,
  providerToken: null,
  providerRefreshToken: null,
};

const navigate = (t: Setup, url: string, canGoBack = false) => {
  t.viewModel().handleNavigationStateChange({
    url,
    canGoBack,
    canGoForward: false,
  } as unknown as WebViewNavigation);
};

const send = (t: Setup, data: object, frameUrl = DASHBOARD) => {
  t.viewModel().handleWebViewMessage(webViewMessage(frameUrl, data));
};

const setup = async () => {
  const t = await setupWelcomeScreenTest();
  navigate(t, DASHBOARD);
  return t;
};

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("WelcomeScreenLogic main web view message trust", () => {
  it("ignores a message from another origin", async () => {
    const t = await setup();
    const vibrate = vi.spyOn(t.app.services.nativeInteraction, "vibrate");
    const initialState = { ...t.logic.state };

    send(
      t,
      { type: MOBILE_VIBRATION_REQUEST_MESSAGE_TYPE, pattern: 50 },
      OTHER,
    );
    send(
      t,
      { type: MOBILE_AUTH_STATE_SYNC_MESSAGE_TYPE, hasAuthSession: true },
      OTHER,
    );
    await t.flush();

    expect(vibrate).not.toHaveBeenCalled();
    expect(t.logic.state).toEqual(initialState);
    expect(t.app.globalLogic.plugins.auth.state.hasAuthSession).toBeNull();
    await t.logic.cleanup();
  });

  it("ignores a message when the top-level page is on another origin", async () => {
    const t = await setup();
    const vibrate = vi.spyOn(t.app.services.nativeInteraction, "vibrate");
    navigate(t, OTHER);

    send(t, { type: MOBILE_VIBRATION_REQUEST_MESSAGE_TYPE, pattern: 50 });

    expect(vibrate).not.toHaveBeenCalled();
    await t.logic.cleanup();
  });

  it("ignores a message without a top-level URL", async () => {
    // A launch from a shared link opens no main page yet.
    const t = await setupWelcomeScreenTest({
      initialize: false,
      inputs: {
        hasShareIntent: true,
        shareIntent: {
          ...emptyShareIntent,
          type: "weburl",
          webUrl: "https://example.com/shared",
        },
      },
    });
    const vibrate = vi.spyOn(t.app.services.nativeInteraction, "vibrate");
    expect(t.logic.state.currentWebViewUrl).toBeNull();

    send(t, { type: MOBILE_VIBRATION_REQUEST_MESSAGE_TYPE, pattern: 50 });

    expect(vibrate).not.toHaveBeenCalled();
    await t.logic.cleanup();
  });

  it("ignores data that is not a bridge message", async () => {
    const t = await setup();
    const initialState = { ...t.logic.state };

    t.viewModel().handleWebViewMessage(webViewMessage(DASHBOARD, "not json"));
    send(t, { type: "UNKNOWN_TYPE" });

    expect(t.logic.state).toEqual(initialState);
    expect(t.webViewCalls).toEqual([]);
    await t.logic.cleanup();
  });
});

describe("WelcomeScreenLogic simple main web view messages", () => {
  it("vibrates with the requested pattern", async () => {
    const t = await setup();
    const vibrate = vi.spyOn(t.app.services.nativeInteraction, "vibrate");

    send(t, { type: MOBILE_VIBRATION_REQUEST_MESSAGE_TYPE, pattern: [10, 20] });
    send(t, { type: MOBILE_VIBRATION_REQUEST_MESSAGE_TYPE, pattern: 30 });

    expect(vibrate.mock.calls).toEqual([[[10, 20]], [30]]);
    await t.logic.cleanup();
  });

  it("ignores a vibration request with an invalid pattern", async () => {
    const t = await setup();
    const vibrate = vi.spyOn(t.app.services.nativeInteraction, "vibrate");

    send(t, { type: MOBILE_VIBRATION_REQUEST_MESSAGE_TYPE, pattern: [] });

    expect(vibrate).not.toHaveBeenCalled();
    await t.logic.cleanup();
  });

  it("opens only http and https external URLs", async () => {
    const t = await setup();
    const openUrl = vi
      .spyOn(t.app.services.nativeLinking, "openUrl")
      .mockResolvedValue(undefined);
    const open = (url: string) =>
      send(t, { type: MOBILE_BROWSER_OPEN_EXTERNAL_URL_MESSAGE_TYPE, url });

    open("https://example.com/a");
    open("http://example.com/b");
    open("mailto:someone@example.com");
    open("javascript:alert(1)");
    open("intent://example.com#Intent;end");

    expect(openUrl.mock.calls).toEqual([
      ["https://example.com/a"],
      ["http://example.com/b"],
    ]);
    await t.logic.cleanup();
  });

  it("applies the color theme that the web runtime reports", async () => {
    const t = await setup();
    const initialTheme = { ...t.app.globalLogic.state };
    const target = initialTheme.colorTheme === "dark" ? "light" : "dark";

    send(t, createMobileShellColorThemeChangedMessage(target, target));

    expect(t.app.globalLogic.state).toEqual({
      ...initialTheme,
      colorTheme: target,
      colorThemePreference: target,
    });
    await t.logic.cleanup();
  });

  it("captures a bridge error as a yellow main web view error", async () => {
    const t = await setup();

    send(t, {
      type: MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR_MESSAGE_TYPE,
      error: "boot failed",
    });

    expect(t.capturedErrors()).toEqual([new Error("boot failed")]);
    await t.logic.cleanup();
  });

  it("sends the latest navigation state when the content script bridge is ready", async () => {
    const t = await setupWelcomeScreenTest();
    send(t, { type: MOBILE_CONTENT_SCRIPT_BRIDGE_READY_MESSAGE_TYPE });
    expect(t.scriptsFor("main")).toEqual([]);

    navigate(t, `${ORIGIN}/notes`, true);
    send(t, { type: MOBILE_CONTENT_SCRIPT_BRIDGE_READY_MESSAGE_TYPE });

    expect(t.scriptsFor("main")).toEqual([
      buildMobileNativeBridgeDispatchScript({
        type: "MEMEX_MOBILE_BROWSER_NAVIGATION_STATE",
        url: `${ORIGIN}/notes`,
        canGoBack: true,
        canGoForward: false,
      }),
    ]);
    expect(t.scriptsFor("child")).toEqual([]);
    await t.logic.cleanup();
  });
});

describe("WelcomeScreenLogic back state messages", () => {
  it("asks the dashboard to consume back after a dashboard back state", async () => {
    const t = await setup();
    const backRequest = buildMobileNativeBridgeDispatchScript({
      type: MOBILE_DASHBOARD_BACK_REQUEST_MESSAGE_TYPE,
    });

    send(t, {
      type: MOBILE_DASHBOARD_BACK_STATE_MESSAGE_TYPE,
      canConsumeBack: true,
    });
    t.goBack();
    expect(t.scriptsFor("main")).toEqual([backRequest]);

    send(t, {
      type: MOBILE_DASHBOARD_BACK_STATE_MESSAGE_TYPE,
      canConsumeBack: false,
    });
    t.webViewCalls.length = 0;
    t.goBack();
    expect(t.scriptsFor("main")).toEqual([]);
    await t.logic.cleanup();
  });

  it("drops the dashboard back state when the page is not the dashboard", async () => {
    const t = await setup();
    navigate(t, `${ORIGIN}/notes`);

    send(t, {
      type: MOBILE_DASHBOARD_BACK_STATE_MESSAGE_TYPE,
      canConsumeBack: true,
    });
    navigate(t, DASHBOARD);
    t.goBack();

    expect(t.scriptsFor("main")).toEqual([]);
    await t.logic.cleanup();
  });

  it("closes the main overlay on hardware back after an overlay back state", async () => {
    const hardwareBack: (() => boolean)[] = [];
    const t = await setupWelcomeScreenTest({ initialize: false });
    vi.spyOn(
      t.app.services.nativeInteraction,
      "subscribeToHardwareBackPress",
    ).mockImplementation((listener) => {
      hardwareBack.push(listener);
      return () => undefined;
    });
    await t.logic.initialize();
    navigate(t, DASHBOARD);
    const overlayBack = buildMobileNativeBridgeDispatchScript({
      type: MOBILE_OVERLAY_BACK_REQUEST_MESSAGE_TYPE,
    });

    send(t, {
      type: MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE,
      hasOpenOverlay: true,
    });
    expect(hardwareBack).toHaveLength(1);
    expect(hardwareBack[0]()).toBe(true);
    expect(t.scriptsFor("main")).toEqual([overlayBack]);

    send(t, {
      type: MOBILE_OVERLAY_BACK_STATE_MESSAGE_TYPE,
      hasOpenOverlay: false,
    });
    t.webViewCalls.length = 0;
    hardwareBack[0]();
    expect(t.scriptsFor("main")).toEqual([]);
    await t.logic.cleanup();
  });
});

describe("WelcomeScreenLogic auth messages from the main web view", () => {
  it("syncs the web auth state and marks the initial auth state resolved", async () => {
    const t = await setup();
    const syncUser = vi.spyOn(t.app.services.revenuecat, "syncUser");
    const initialState = { ...t.logic.state };
    const initialAuth = { ...t.app.globalLogic.plugins.auth.state };
    expect(initialState.hasResolvedInitialAuthState).toBe(false);

    send(t, {
      type: MOBILE_AUTH_STATE_SYNC_MESSAGE_TYPE,
      hasAuthSession: true,
      userId: "user-9",
      remainingUsageBalanceMicros: 5000,
    });
    await t.flush();

    expect(t.logic.state).toEqual({
      ...initialState,
      hasResolvedInitialAuthState: true,
    });
    await vi.waitFor(() =>
      expect(t.app.globalLogic.plugins.auth.state).toEqual({
        ...initialAuth,
        syncWebAuthState: "success",
        hasAuthSession: true,
        currentUserId: "user-9",
        remainingUsageBalanceMicros: 5000,
      }),
    );
    expect(syncUser).toHaveBeenCalledWith("user-9");
    await t.logic.cleanup();
  });

  it("stores the native auth session of an auth session sync", async () => {
    const t = await setup();
    const initialState = { ...t.logic.state };
    const initialAuth = { ...t.app.globalLogic.plugins.auth.state };

    send(t, { type: MOBILE_AUTH_SESSION_SYNC_MESSAGE_TYPE, session });
    await t.flush();

    expect(t.logic.state).toEqual({
      ...initialState,
      hasResolvedInitialAuthState: true,
    });
    expect(t.app.globalLogic.plugins.auth.state).toEqual({
      ...initialAuth,
      currentAuthSession: session,
      hasAuthSession: true,
      currentUserId: "user-1",
    });
    await t.logic.cleanup();
  });

  it("keeps a known native session through a stale empty auth session sync", async () => {
    const t = await setup();
    t.app.globalLogic.plugins.auth.setNativeAuthSession(session);
    const initialAuth = { ...t.app.globalLogic.plugins.auth.state };
    expect(initialAuth.currentUserId).toBe("user-1");

    send(t, { type: MOBILE_AUTH_SESSION_SYNC_MESSAGE_TYPE, session: null });

    expect(t.app.globalLogic.plugins.auth.state).toEqual(initialAuth);
    expect(t.logic.state.hasResolvedInitialAuthState).toBe(true);
    await t.logic.cleanup();
  });

  it("applies an empty auth session sync when no native session exists", async () => {
    const t = await setup();
    const initialAuth = { ...t.app.globalLogic.plugins.auth.state };

    send(t, { type: MOBILE_AUTH_SESSION_SYNC_MESSAGE_TYPE, session: null });

    expect(t.logic.state.hasResolvedInitialAuthState).toBe(true);
    expect(t.app.globalLogic.plugins.auth.state).toEqual({
      ...initialAuth,
      currentAuthSession: null,
      hasAuthSession: false,
    });
    await t.logic.cleanup();
  });
});
