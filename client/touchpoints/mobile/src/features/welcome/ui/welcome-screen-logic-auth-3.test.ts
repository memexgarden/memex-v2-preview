import { afterEach, describe, expect, it, vi } from "vitest";
import type { WebViewNavigation } from "react-native-webview";
import type {
  ShouldStartLoadRequest,
  WebViewOpenWindowEvent,
} from "react-native-webview/lib/WebViewTypes";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import {
  setupWelcomeScreenTest,
  webViewMessage,
} from "./welcome-screen-test-setup";

const ORIGIN = "http://127.0.0.1:3000";
const OTHER_SITE = "https://other.example.com/page";
const AUTH_URL = `${ORIGIN}/auth?mobileApp=1&mobilePlatform=ios&mobileOauthCallbackUrl=memex%3A%2F%2Fauth%2Fcallback`;

const base64Url = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
const makeSession = (claims: { sub?: string }): AuthSessionPayload => ({
  accessToken: `${base64Url({ alg: "none" })}.${base64Url({ iss: "http://127.0.0.1:54321/auth/v1", ...claims })}.sig`,
  refreshToken: "refresh-1",
  expiresAt: 4_000_000_000,
  tokenType: "bearer",
  providerToken: null,
  providerRefreshToken: null,
});
const session = makeSession({});
const sessionWithUser = makeSession({ sub: "user-1" });

const live: Awaited<ReturnType<typeof setupWelcomeScreenTest>>[] = [];
const setup = async () => {
  const t = await setupWelcomeScreenTest();
  live.push(t);
  return t;
};
type Test = Awaited<ReturnType<typeof setup>>;

afterEach(async () => {
  vi.restoreAllMocks();
  for (const t of live.splice(0)) await t.logic.cleanup();
});

const auth = (t: Test) => t.app.globalLogic.plugins.auth;
const signedOut = async (t: Test) => {
  await auth(t).setWebAuthState({ hasAuthSession: false });
  await t.flush();
};
const nav = (url: string) => ({ url }) as unknown as WebViewNavigation;
const load = (url: string) => ({ url }) as unknown as ShouldStartLoadRequest;
const authMessage = (t: Test, data: unknown, url = `${ORIGIN}/auth`) =>
  t.viewModel().handleAuthWebViewMessage(webViewMessage(url, data));
const openedAuth = (openerSurface: string, reason?: string) => ({
  url: AUTH_URL,
  openerSurface,
  reason,
});

describe("auth web view messages", () => {
  const open = async (t: Test) => {
    await signedOut(t);
    t.logic.operations.openAuthWebView("x");
    return { ...t.logic.state };
  };

  it("ignores messages when no prompt is open or the origin is wrong", async () => {
    const t = await setup();
    const vibrate = vi.spyOn(t.app.services.nativeInteraction, "vibrate");
    const message = { type: "MEMEX_MOBILE_VIBRATION_REQUEST", pattern: 5 };
    authMessage(t, message);
    await open(t);
    authMessage(t, message, OTHER_SITE);
    t.viewModel().handleAuthWebViewNavigationStateChange(nav(OTHER_SITE));
    authMessage(t, message);
    expect(vibrate).not.toHaveBeenCalled();
    t.viewModel().handleAuthWebViewNavigationStateChange(nav(`${ORIGIN}/auth`));
    authMessage(t, message);
    expect(vibrate).toHaveBeenCalledExactlyOnceWith(5);
  });

  it("ignores unparsable messages", async () => {
    const t = await setup();
    const initial = await open(t);
    authMessage(t, "not json");
    authMessage(t, { type: "UNKNOWN" });
    expect(t.logic.state).toEqual(initial);
  });

  it("syncs the web auth state", async () => {
    const t = await setup();
    await open(t);
    authMessage(t, {
      type: "MEMEX_MOBILE_AUTH_STATE_SYNC",
      hasAuthSession: true,
      userId: "user-2",
      remainingUsageBalanceMicros: 7,
    });
    await t.flush();
    expect(auth(t).state).toMatchObject({
      hasAuthSession: true,
      currentUserId: "user-2",
      remainingUsageBalanceMicros: 7,
    });
  });

  it("stores a synced session and completes the sign in", async () => {
    const t = await setup();
    await open(t);
    authMessage(t, {
      type: "MEMEX_MOBILE_AUTH_SESSION_SYNC",
      session: session,
    });
    expect(auth(t).state.currentAuthSession).toEqual(session);
    expect(t.logic.state.authWebViewState).toBeNull();
    expect(t.logic.operations.hasRecentlyAcceptedAuthSession()).toBe(true);
  });

  it("applies an empty session sync without the stale check", async () => {
    const t = await setup();
    auth(t).setNativeAuthSession(sessionWithUser);
    t.logic.operations.openAuthWebView("other-reason");
    expect(t.logic.state.authWebViewState).toBeNull();
    t.logic.operations.closeAuthWebView();
    auth(t).setNativeAuthSession(null);
    await open(t);
    auth(t).setNativeAuthSession(sessionWithUser);
    authMessage(t, { type: "MEMEX_MOBILE_AUTH_SESSION_SYNC", session: null });
    expect(auth(t).state.currentAuthSession).toBeNull();
  });

  it("answers purchase and share requests on the auth surface only", async () => {
    const t = await setup();
    await open(t);
    vi.spyOn(t.app.services.nativeShare, "share").mockResolvedValue({
      status: "shared",
    });
    const request = (type: string, requestId: string) => ({
      type,
      requestId,
      source: "test",
      url: "https://example.com/shared",
    });
    authMessage(t, request("MEMEX_MOBILE_UPGRADE_REQUEST", "up-1"));
    authMessage(t, request("MEMEX_MOBILE_RESTORE_PURCHASE_REQUEST", "re-1"));
    authMessage(t, request("MEMEX_MOBILE_SHARE_REQUEST", "sh-1"));
    for (let index = 0; index < 10; index++) await t.flush();
    const scripts = t.scriptsFor("auth");
    expect(scripts).toHaveLength(3);
    expect(scripts[0]).toContain("up-1");
    expect(scripts[1]).toContain("re-1");
    expect(scripts[2]).toContain("sh-1");
    expect(t.scriptsFor("main")).toEqual([]);
  });

  it("sends back and forward commands to the auth web view", async () => {
    const t = await setup();
    await open(t);
    for (const command of ["back", "forward"]) {
      authMessage(t, {
        type: "MEMEX_MOBILE_BROWSER_NAVIGATION_COMMAND",
        command,
      });
    }
    expect(t.webViewCalls).toEqual([
      { surface: "auth", method: "goBack", args: [] },
      { surface: "auth", method: "goForward", args: [] },
    ]);
  });

  it("opens web links outside the app and nothing else", async () => {
    const t = await setup();
    await open(t);
    const openUrl = vi
      .spyOn(t.app.services.nativeLinking, "openUrl")
      .mockResolvedValue();
    for (const url of ["https://example.com/a", "intent://x", "file:///etc"]) {
      authMessage(t, { type: "MEMEX_MOBILE_BROWSER_OPEN_EXTERNAL_URL", url });
    }
    expect(openUrl.mock.calls).toEqual([["https://example.com/a"]]);
  });

  it("shows an image in full screen and reports runtime errors", async () => {
    const t = await setup();
    const initial = await open(t);
    authMessage(t, {
      type: "MEMEX_MOBILE_IMAGE_FULLSCREEN_REQUEST",
      url: "https://example.com/i.png",
      altText: "alt",
    });
    expect(t.logic.state).toEqual({
      ...initial,
      imageFullscreenState: {
        url: "https://example.com/i.png",
        altText: "alt",
      },
    });
    const capture = vi.spyOn(t.app.services.errorHandling, "captureError");
    authMessage(t, {
      type: "MEMEX_MOBILE_CONTENT_SCRIPT_BRIDGE_ERROR",
      error: "boot failed",
    });
    expect(capture.mock.calls).toEqual([
      [
        new Error("boot failed"),
        { context: "auth-webview:sidebar-runtime-boot", errorClass: "yellow" },
      ],
    ]);
  });
});

describe("auth web view navigation", () => {
  it("opens only web links of a new window outside the app", async () => {
    const t = await setup();
    const openUrl = vi
      .spyOn(t.app.services.nativeLinking, "openUrl")
      .mockResolvedValue();
    const win = (targetUrl?: string) =>
      ({ nativeEvent: { targetUrl } }) as unknown as WebViewOpenWindowEvent;
    const { handleAuthWebViewOpenWindow } = t.viewModel();
    handleAuthWebViewOpenWindow(win(undefined));
    handleAuthWebViewOpenWindow(win("mailto:a@b.c"));
    handleAuthWebViewOpenWindow(win("https://example.com/terms"));
    expect(openUrl.mock.calls).toEqual([["https://example.com/terms"]]);
  });

  it("blocks a Memex page that carries a session in its fragment", async () => {
    const t = await setup();
    const { handleAuthShouldStartLoad } = t.viewModel();
    const fragment = "#access_token=a&refresh_token=b";
    expect(handleAuthShouldStartLoad(load(`${ORIGIN}/auth${fragment}`))).toBe(
      false,
    );
    expect(handleAuthShouldStartLoad(load(`${ORIGIN}/auth`))).toBe(true);
    expect(handleAuthShouldStartLoad(load(`${OTHER_SITE}${fragment}`))).toBe(
      true,
    );
    expect(
      handleAuthShouldStartLoad(load(`${ORIGIN}/auth#access_token=a`)),
    ).toBe(true);
  });

  it("closes the prompt and allows a new request after it", async () => {
    const t = await setup();
    await signedOut(t);
    t.logic.operations.openAuthWebView("x");
    t.viewModel().closeAuthWebView();
    expect(t.logic.state.authWebViewState).toBeNull();
    t.logic.operations.openAuthWebView("y");
    expect(t.logic.state.authWebViewState).toEqual(openedAuth("main", "y"));
  });

  it("uses a new prompt page for the trust check after a close", async () => {
    const t = await setup();
    await signedOut(t);
    t.logic.operations.openAuthWebView("x");
    t.viewModel().handleAuthWebViewNavigationStateChange(nav(OTHER_SITE));
    t.viewModel().closeAuthWebView();
    t.logic.operations.openAuthWebView("y");
    const vibrate = vi.spyOn(t.app.services.nativeInteraction, "vibrate");
    authMessage(t, { type: "MEMEX_MOBILE_VIBRATION_REQUEST", pattern: [1, 2] });
    expect(vibrate).toHaveBeenCalledExactlyOnceWith([1, 2]);
  });
});
