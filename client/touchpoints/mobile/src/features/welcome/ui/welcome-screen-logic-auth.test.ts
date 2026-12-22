import { afterEach, describe, expect, it, vi } from "vitest";
import type { WebViewNavigation } from "react-native-webview";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import {
  setupWelcomeScreenTest,
  webViewMessage,
} from "./welcome-screen-test-setup";

const ORIGIN = "http://127.0.0.1:3000";
const AUTH_URL = `${ORIGIN}/auth?mobileApp=1&mobilePlatform=ios&mobileOauthCallbackUrl=memex%3A%2F%2Fauth%2Fcallback`;
const OTHER_SITE = "https://other.example.com/page";

const base64Url = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
/** A session whose token issuer matches the test backend (or another one). */
const makeSession = (
  claims: { iss?: string; sub?: string },
  refreshToken = "refresh-1",
): AuthSessionPayload => ({
  accessToken: `${base64Url({ alg: "none" })}.${base64Url(claims)}.sig`,
  refreshToken,
  expiresAt: 4_000_000_000,
  tokenType: "bearer",
  providerToken: null,
  providerRefreshToken: null,
});
const MATCHING = { iss: "http://127.0.0.1:54321/auth/v1" };
const sessionNoUser = makeSession(MATCHING);
const sessionWithUser = makeSession({ ...MATCHING, sub: "user-1" });
const sessionOtherBackend = makeSession({
  iss: "https://other.example.com/v1",
});

const live: Awaited<ReturnType<typeof setupWelcomeScreenTest>>[] = [];
const setup = async (
  options: Parameters<typeof setupWelcomeScreenTest>[0] = {},
) => {
  const t = await setupWelcomeScreenTest(options);
  live.push(t);
  return t;
};
type Test = Awaited<ReturnType<typeof setup>>;

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const t of live.splice(0)) await t.logic.cleanup();
});

const auth = (t: Test) => t.app.globalLogic.plugins.auth;
const signedOut = async (t: Test) => {
  await auth(t).setWebAuthState({ hasAuthSession: false });
  await t.flush();
};
const mainMessage = (t: Test, data: unknown, url = `${ORIGIN}/dashboard`) =>
  t.viewModel().handleWebViewMessage(webViewMessage(url, data));
const nav = (url: string) => ({ url }) as unknown as WebViewNavigation;
const authRequired = (reason?: string) => ({
  type: "MEMEX_MOBILE_AUTH_REQUIRED",
  reason,
});
const openedAuth = (openerSurface: string, reason?: string) => ({
  url: AUTH_URL,
  openerSurface,
  reason,
});

describe("auth prompt requests", () => {
  it("opens the prompt for an auth required message of the main view", async () => {
    const t = await setup();
    await signedOut(t);
    const initial = { ...t.logic.state };
    expect(t.logic.state).toEqual({ ...initial, authWebViewState: null });
    mainMessage(t, authRequired("expired"));
    expect(t.logic.state).toEqual({
      ...initial,
      authWebViewState: openedAuth("main", "expired"),
    });
    expect(t.webViewCalls).toEqual([]);
  });

  it("ignores auth required from another origin or another top-level page", async () => {
    const t = await setup();
    await signedOut(t);
    const initial = { ...t.logic.state };
    mainMessage(t, authRequired("x"), `${OTHER_SITE}`);
    expect(t.logic.state).toEqual(initial);
    t.viewModel().handleNavigationStateChange(nav(OTHER_SITE));
    mainMessage(t, authRequired("x"));
    expect(t.logic.state).toEqual(initial);
    t.viewModel().handleNavigationStateChange(nav(`${ORIGIN}/dashboard`));
    mainMessage(t, authRequired("x"));
    expect(t.logic.state.authWebViewState).toEqual(openedAuth("main", "x"));
  });

  it("ignores auth required from the child view", async () => {
    const t = await setup();
    t.logic.operations.openUrlInChildWebView(OTHER_SITE);
    await signedOut(t);
    t.viewModel().closeAuthWebView();
    const initial = { ...t.logic.state };
    t.viewModel().handleChildWebViewMessage(
      webViewMessage(OTHER_SITE, authRequired("x")),
    );
    expect(t.logic.state).toEqual(initial);
  });

  it("opens the prompt for an auth required message of the sidebar view", async () => {
    const t = await setup();
    t.logic.operations.openUrlInChildWebView(OTHER_SITE);
    await signedOut(t);
    expect(t.logic.state.authWebViewState).toEqual(
      openedAuth("child", "child-webview-missing-shell-session"),
    );
    t.viewModel().closeAuthWebView();
    const vm = t.viewModel();
    const sidebarMessage = () =>
      vm.handleSidebarWebViewMessage(
        webViewMessage(`${ORIGIN}/sidebar`, authRequired("side")),
      );
    sidebarMessage();
    expect(t.logic.state.authWebViewState).toBeNull();
    vm.handleSidebarNavigationStateChange(nav(vm.sidebarViewUrl));
    sidebarMessage();
    expect(t.logic.state.authWebViewState).toEqual(
      openedAuth("sidebar", "side"),
    );
  });

  it("holds the request until the auth state is known, then opens it once", async () => {
    const t = await setup();
    const initial = { ...t.logic.state };
    mainMessage(t, authRequired("late"));
    expect(t.logic.state).toEqual(initial);
    await signedOut(t);
    expect(t.logic.state).toEqual({
      ...initial,
      authWebViewState: openedAuth("main", "late"),
    });
    t.viewModel().closeAuthWebView();
    await auth(t).setWebAuthState({ hasAuthSession: true });
    await auth(t).setWebAuthState({ hasAuthSession: false });
    await t.flush();
    expect(t.logic.state.authWebViewState).toBeNull();
  });

  it("drops the held request when a session arrives", async () => {
    const t = await setup();
    mainMessage(t, authRequired("late"));
    auth(t).setNativeAuthSession(sessionNoUser);
    await t.flush();
    auth(t).setNativeAuthSession(null);
    await t.flush();
    expect(t.logic.state.authWebViewState).toBeNull();
  });

  it("holds a sidebar request ahead of the missing child session prompt", async () => {
    const t = await setup();
    t.logic.operations.openUrlInChildWebView(OTHER_SITE);
    t.logic.operations.openAuthWebView("held", "sidebar");
    await signedOut(t);
    expect(t.logic.state.authWebViewState).toEqual(
      openedAuth("sidebar", "held"),
    );
  });

  it("opens the prompt when the child view has no usable session", async () => {
    const t = await setup();
    await signedOut(t);
    t.logic.operations.openUrlInChildWebView(OTHER_SITE);
    await t.flush();
    expect(t.logic.state.authWebViewState).toEqual(
      openedAuth("child", "child-webview-missing-shell-session"),
    );
  });

  it("does not open the prompt for a child view when a session exists", async () => {
    const t = await setup();
    auth(t).setNativeAuthSession(sessionNoUser);
    await t.flush();
    t.logic.operations.openUrlInChildWebView(OTHER_SITE);
    await t.flush();
    expect(t.logic.state.authWebViewState).toBeNull();
  });

  it("clears a session of another backend and opens the prompt", async () => {
    const t = await setup();
    auth(t).setNativeAuthSession(sessionOtherBackend);
    await t.flush();
    expect(t.logic.state.authWebViewState).toEqual(
      openedAuth("child", "native-auth-session-backend-mismatch"),
    );
    expect(auth(t).state.currentAuthSession).toBeNull();
    expect(auth(t).state.hasAuthSession).toBe(false);
  });

  it("keeps a session of another backend when it has a user", async () => {
    const t = await setup();
    auth(t).setNativeAuthSession(
      makeSession({ iss: "https://other.example.com/v1", sub: "user-9" }),
    );
    await t.flush();
    expect(t.logic.state.authWebViewState).toBeNull();
    expect(auth(t).state.currentAuthSession).not.toBeNull();
  });

  it("opens the main view at the dashboard when its URL is unknown", async () => {
    const t = await setup({
      inputs: { searchParams: { dataUrl: "memexShareKey" } },
    });
    expect(t.logic.state.currentWebViewUrl).toBeNull();
    await signedOut(t);
    expect(t.logic.state.currentWebViewUrl).toBeNull();
    t.logic.receiveInputs(
      t.nextInputs({
        hasShareIntent: true,
        shareIntent: {
          files: null,
          text: null,
          webUrl: null,
          type: null,
          meta: null,
        },
      }),
    );
    await t.flush();
    expect(t.logic.state.currentWebViewUrl).toBeNull();
    await auth(t).setWebAuthState({ hasAuthSession: true });
    await t.flush();
    expect(t.logic.state.currentWebViewUrl).toBe(
      `${ORIGIN}/dashboard?mobileApp=1&mobilePlatform=ios&mobileOauthCallbackUrl=memex%3A%2F%2Fauth%2Fcallback`,
    );
  });
});

describe("auth prompt guards", () => {
  it("ignores a second request while the prompt is open", async () => {
    const t = await setup();
    await signedOut(t);
    t.logic.operations.openAuthWebView("first", "main");
    t.logic.operations.openAuthWebView("second", "sidebar");
    expect(t.logic.state.authWebViewState).toEqual(openedAuth("main", "first"));
  });

  it("ignores a request while a native session exists", async () => {
    const t = await setup();
    auth(t).setNativeAuthSession(sessionNoUser);
    await t.flush();
    t.logic.operations.openAuthWebView("x");
    expect(t.logic.state.authWebViewState).toBeNull();
  });

  it("ignores a request within 4 s of an accepted session unless the session is invalid", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_000_000);
    const t = await setup();
    await signedOut(t);
    t.logic.operations.completeAuthWebViewSignIn(sessionNoUser);
    t.logic.operations.openAuthWebView("soon");
    expect(t.logic.state.authWebViewState).toBeNull();
    vi.setSystemTime(1_003_999);
    t.logic.operations.openAuthWebView("soon");
    expect(t.logic.state.authWebViewState).toBeNull();
    vi.setSystemTime(1_004_000);
    t.logic.operations.openAuthWebView("later");
    expect(t.logic.state.authWebViewState).toEqual(openedAuth("main", "later"));
    t.logic.operations.closeAuthWebView();
    t.logic.operations.completeAuthWebViewSignIn(sessionNoUser);
    t.logic.operations.openAuthWebView(
      "sidebar-runtime-invalid-auth-session",
      "sidebar",
    );
    expect(t.logic.state.authWebViewState).toEqual(
      openedAuth("sidebar", "sidebar-runtime-invalid-auth-session"),
    );
    expect(t.logic.operations.hasRecentlyAcceptedAuthSession()).toBe(false);
  });

  it("clears the native session when an invalid session reason opens the prompt", async () => {
    const t = await setup();
    auth(t).setNativeAuthSession(sessionNoUser);
    await t.flush();
    t.logic.operations.openAuthWebView(
      "sidebar-runtime-invalid-auth-session",
      "sidebar",
    );
    expect(auth(t).state.currentAuthSession).toBeNull();
    expect(t.logic.state.authWebViewState).toEqual(
      openedAuth("sidebar", "sidebar-runtime-invalid-auth-session"),
    );
  });

  it("keeps the native session of a known user instead of opening the prompt", async () => {
    const t = await setup();
    auth(t).setNativeAuthSession(sessionWithUser);
    await t.flush();
    expect(t.logic.operations.shouldKeepNativeSessionDuringAuthSettle()).toBe(
      true,
    );
    expect(t.logic.operations.shouldSuppressAuthPromptForNativeSession()).toBe(
      true,
    );
    expect(
      t.logic.operations.shouldSuppressAuthPromptForNativeSession(
        "sidebar-runtime-invalid-auth-session",
      ),
    ).toBe(true);
    expect(
      t.logic.operations.shouldSuppressAuthPromptForNativeSession("other"),
    ).toBe(false);
    expect(t.logic.operations.shouldIgnoreStaleEmptyAuthSessionSync()).toBe(
      true,
    );
    expect(
      t.logic.operations.shouldIgnoreStaleEmptyAuthSessionSync("other"),
    ).toBe(false);
    t.logic.operations.openAuthWebView("sidebar-runtime-invalid-auth-session");
    expect(t.logic.state.authWebViewState).toBeNull();
    expect(auth(t).state.currentAuthSession).toEqual(sessionWithUser);
  });

  it("does not keep a native session without a user after the settle time", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(2_000_000);
    const t = await setup();
    expect(t.logic.operations.shouldKeepNativeSessionDuringAuthSettle()).toBe(
      false,
    );
    auth(t).setNativeAuthSession(sessionNoUser);
    t.logic.operations.completeAuthWebViewSignIn(sessionNoUser);
    expect(t.logic.operations.hasRecentlyAcceptedAuthSession()).toBe(true);
    expect(t.logic.operations.shouldKeepNativeSessionDuringAuthSettle()).toBe(
      true,
    );
    vi.setSystemTime(2_014_999);
    expect(t.logic.operations.hasRecentlyAcceptedAuthSession()).toBe(true);
    vi.setSystemTime(2_015_000);
    expect(t.logic.operations.hasRecentlyAcceptedAuthSession()).toBe(false);
    expect(t.logic.operations.shouldKeepNativeSessionDuringAuthSettle()).toBe(
      false,
    );
    expect(t.logic.operations.shouldIgnoreStaleEmptyAuthSessionSync()).toBe(
      false,
    );
  });

  it("closes the prompt for an auth required message when a session exists", async () => {
    const t = await setup();
    await signedOut(t);
    t.logic.operations.openAuthWebView("first");
    auth(t).setNativeAuthSession(sessionNoUser);
    await t.flush();
    const initial = { ...t.logic.state };
    expect(initial.authWebViewState).not.toBeNull();
    mainMessage(t, authRequired("again"));
    expect(t.logic.state).toEqual({ ...initial, authWebViewState: null });
    expect(t.logic.operations.hasRecentlyAcceptedAuthSession()).toBe(true);
  });

  it("opens the prompt again for an invalid session even with a session", async () => {
    const t = await setup();
    auth(t).setNativeAuthSession(sessionNoUser);
    await t.flush();
    mainMessage(t, authRequired("sidebar-runtime-invalid-auth-session"));
    expect(t.logic.state.authWebViewState).toEqual(
      openedAuth("main", "sidebar-runtime-invalid-auth-session"),
    );
    expect(auth(t).state.currentAuthSession).toBeNull();
  });

  it("clears the settle window and the prompt after a sign in", async () => {
    const t = await setup();
    await signedOut(t);
    t.logic.operations.openAuthWebView("x");
    t.logic.operations.completeAuthWebViewSignIn(sessionNoUser);
    expect(t.logic.state.authWebViewState).toBeNull();
    expect(t.logic.operations.hasRecentlyAcceptedAuthSession()).toBe(true);
  });
});

describe("main view session sync", () => {
  const sync = (session: AuthSessionPayload | null, reason?: string) => ({
    type: "MEMEX_MOBILE_AUTH_SESSION_SYNC",
    session,
    reason,
  });

  it("stores a synced session and closes the prompt", async () => {
    const t = await setup();
    await signedOut(t);
    t.logic.operations.openAuthWebView("x");
    mainMessage(t, sync(sessionWithUser));
    expect(auth(t).state.currentAuthSession).toEqual(sessionWithUser);
    expect(t.logic.state.authWebViewState).toBeNull();
    expect(t.logic.state.hasResolvedInitialAuthState).toBe(true);
  });

  it("ignores an empty sync while the native session of a user is kept", async () => {
    const t = await setup();
    auth(t).setNativeAuthSession(sessionWithUser);
    mainMessage(t, sync(null));
    expect(auth(t).state.currentAuthSession).toEqual(sessionWithUser);
    mainMessage(t, sync(null, "signed-out"));
    expect(auth(t).state.currentAuthSession).toBeNull();
  });

  it("applies an empty sync when no session is kept", async () => {
    const t = await setup();
    await signedOut(t);
    mainMessage(t, sync(null));
    expect(auth(t).state.currentAuthSession).toBeNull();
    expect(t.logic.state.hasResolvedInitialAuthState).toBe(true);
  });
});
