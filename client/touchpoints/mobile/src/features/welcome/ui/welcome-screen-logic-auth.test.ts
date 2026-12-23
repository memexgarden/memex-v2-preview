import { afterEach, describe, expect, it, vi } from "vitest";
import type { WebViewNavigation } from "react-native-webview";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import {
  setupWelcomeScreenTest,
  webViewMessage,
} from "./test-welcome-screen-setup";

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
/** The sidebar next to an open website asks for a sign-in. */
const requireAuthFromSidebar = (t: Test, reason?: string) => {
  const vm = t.viewModel();
  vm.handleSidebarNavigationStateChange(nav(vm.sidebarViewUrl));
  vm.handleSidebarWebViewMessage(
    webViewMessage(`${ORIGIN}/sidebar`, authRequired(reason)),
  );
};
const sessionSync = (session: AuthSessionPayload | null, reason?: string) => ({
  type: "MEMEX_MOBILE_AUTH_SESSION_SYNC",
  session,
  reason,
});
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
    t.openPage(OTHER_SITE);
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
    t.openPage(OTHER_SITE);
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
    t.openPage(OTHER_SITE);
    requireAuthFromSidebar(t, "held");
    await signedOut(t);
    expect(t.logic.state.authWebViewState).toEqual(
      openedAuth("sidebar", "held"),
    );
  });

  it("opens the prompt when the child view has no usable session", async () => {
    const t = await setup();
    await signedOut(t);
    t.openPage(OTHER_SITE);
    await t.flush();
    expect(t.logic.state.authWebViewState).toEqual(
      openedAuth("child", "child-webview-missing-shell-session"),
    );
  });

  it("does not open the prompt for a child view when a session exists", async () => {
    const t = await setup();
    auth(t).setNativeAuthSession(sessionNoUser);
    await t.flush();
    t.openPage(OTHER_SITE);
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
    t.requireAuth("first");
    t.openPage(OTHER_SITE);
    requireAuthFromSidebar(t, "second");
    expect(t.logic.state.authWebViewState).toEqual(openedAuth("main", "first"));
  });

  it("ignores a request while a native session exists", async () => {
    const t = await setup();
    auth(t).setNativeAuthSession(sessionNoUser);
    await t.flush();
    t.requireAuth("x");
    expect(t.logic.state.authWebViewState).toBeNull();
  });

  it("ignores a request within 4 s of an accepted session unless the session is invalid", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(1_000_000);
    const t = await setup();
    /** The page signs in, then native loses the session at once. */
    const signInAndLoseSession = async () => {
      mainMessage(t, sessionSync(sessionNoUser));
      auth(t).setNativeAuthSession(null);
      await t.flush();
    };
    await signInAndLoseSession();
    t.requireAuth("soon");
    expect(t.logic.state.authWebViewState).toBeNull();
    vi.setSystemTime(1_003_999);
    t.requireAuth("soon");
    expect(t.logic.state.authWebViewState).toBeNull();
    vi.setSystemTime(1_004_000);
    t.requireAuth("later");
    expect(t.logic.state.authWebViewState).toEqual(openedAuth("main", "later"));
    t.viewModel().closeAuthWebView();
    await signInAndLoseSession();
    t.openPage(OTHER_SITE);
    requireAuthFromSidebar(t, "sidebar-runtime-invalid-auth-session");
    expect(t.logic.state.authWebViewState).toEqual(
      openedAuth("sidebar", "sidebar-runtime-invalid-auth-session"),
    );
    // The invalid session also ended the 4 s window.
    t.viewModel().closeAuthWebView();
    t.requireAuth("again");
    expect(t.logic.state.authWebViewState).toEqual(openedAuth("main", "again"));
  });

  it("clears the native session when an invalid session reason opens the prompt", async () => {
    const t = await setup();
    auth(t).setNativeAuthSession(sessionNoUser);
    await t.flush();
    t.openPage(OTHER_SITE);
    requireAuthFromSidebar(t, "sidebar-runtime-invalid-auth-session");
    expect(auth(t).state.currentAuthSession).toBeNull();
    expect(t.logic.state.authWebViewState).toEqual(
      openedAuth("sidebar", "sidebar-runtime-invalid-auth-session"),
    );
  });

  it("keeps the native session of a known user instead of opening the prompt", async () => {
    const t = await setup();
    auth(t).setNativeAuthSession(sessionWithUser);
    await t.flush();
    for (const reason of [
      undefined,
      "sidebar-runtime-invalid-auth-session",
      "other",
    ]) {
      t.requireAuth(reason);
      expect(t.logic.state.authWebViewState).toBeNull();
      expect(auth(t).state.currentAuthSession).toEqual(sessionWithUser);
    }
  });

  it("keeps a native session without a user only for the settle time", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(2_000_000);
    const t = await setup();
    mainMessage(t, sessionSync(sessionNoUser));
    vi.setSystemTime(2_014_999);
    mainMessage(t, sessionSync(null));
    expect(auth(t).state.currentAuthSession).toEqual(sessionNoUser);
    vi.setSystemTime(2_015_000);
    mainMessage(t, sessionSync(null));
    expect(auth(t).state.currentAuthSession).toBeNull();
  });

  it("closes the prompt for an auth required message when a session exists", async () => {
    const t = await setup();
    await signedOut(t);
    t.requireAuth("first");
    auth(t).setNativeAuthSession(sessionNoUser);
    await t.flush();
    const initial = { ...t.logic.state };
    expect(initial.authWebViewState).not.toBeNull();
    mainMessage(t, authRequired("again"));
    expect(t.logic.state).toEqual({ ...initial, authWebViewState: null });
    // The known session counts as accepted: a request right after it waits.
    auth(t).setNativeAuthSession(null);
    await t.flush();
    t.requireAuth("soon");
    expect(t.logic.state.authWebViewState).toBeNull();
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
});

describe("main view session sync", () => {
  it("stores a synced session and closes the prompt", async () => {
    const t = await setup();
    await signedOut(t);
    t.requireAuth("x");
    mainMessage(t, sessionSync(sessionWithUser));
    expect(auth(t).state.currentAuthSession).toEqual(sessionWithUser);
    expect(t.logic.state.authWebViewState).toBeNull();
    expect(t.logic.state.hasResolvedInitialAuthState).toBe(true);
  });

  it("ignores an empty sync while the native session of a user is kept", async () => {
    const t = await setup();
    auth(t).setNativeAuthSession(sessionWithUser);
    mainMessage(t, sessionSync(null));
    expect(auth(t).state.currentAuthSession).toEqual(sessionWithUser);
    mainMessage(t, sessionSync(null, "signed-out"));
    expect(auth(t).state.currentAuthSession).toBeNull();
  });

  it("applies an empty sync when no session is kept", async () => {
    const t = await setup();
    await signedOut(t);
    mainMessage(t, sessionSync(null));
    expect(auth(t).state.currentAuthSession).toBeNull();
    expect(t.logic.state.hasResolvedInitialAuthState).toBe(true);
  });
});
