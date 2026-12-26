import { afterEach, describe, expect, it, vi } from "vitest";
import type { ShouldStartLoadRequest } from "react-native-webview/lib/WebViewTypes";
import { OAuthTwoFactorRequired } from "@app/common/features/core/utils/instance/oauth-callback";
import type { MobileOAuthBridgeResult } from "@app/common/features/auth/types";
import type { AuthSessionPayload } from "@app/common/features/auth/services/types";
import {
  setupWelcomeScreenTest,
  webViewMessage,
  type WebViewSurfaceName,
} from "./test-welcome-screen-setup";

const ORIGIN = "http://127.0.0.1:3000";
const OTHER_SITE = "https://other.example.com/page";
const AUTHORIZE = "https://auth.example.com/authorize?scopes=read+write";
const CALLBACK = "memex://auth/callback";
const NATIVE_CALLBACK = `${CALLBACK}?memex_native_oauth=1&memex_native_provider=google`;
const base64Url = (value: unknown) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
const session: AuthSessionPayload = {
  accessToken: `${base64Url({ alg: "none" })}.${base64Url({ iss: "http://127.0.0.1:54321/auth/v1" })}.sig`,
  refreshToken: "refresh-1",
  expiresAt: 4_000_000_000,
  tokenType: "bearer",
  providerToken: null,
  providerRefreshToken: null,
};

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
  vi.restoreAllMocks();
  for (const t of live.splice(0)) await t.logic.cleanup();
});

const auth = (t: Test) => t.app.globalLogic.plugins.auth;
const drain = async (t: Test) => {
  for (let index = 0; index < 10; index++) await t.flush();
};
const switchToAndroid = (t: Test) =>
  Object.defineProperty(t.app.services.nativeRuntime, "platform", {
    value: "android",
  });
const load = (url: string, extra: object = {}) =>
  ({ url, ...extra }) as unknown as ShouldStartLoadRequest;
const mainMessage = (t: Test, data: unknown, url = `${ORIGIN}/dashboard`) =>
  t.viewModel().handleWebViewMessage(webViewMessage(url, data));
const oauthRequest = (
  provider = "google",
  requestId = "req-1",
  returnUrl = CALLBACK,
) => ({
  type: "MEMEX_MOBILE_OAUTH_REQUEST",
  provider,
  requestId,
  returnUrl,
  scopes: "read",
  linkAccessToken: "link-1",
});
/** The results the Logic dispatched to a web view, read from its scripts. */
const results = (t: Test, surface: WebViewSurfaceName = "main") =>
  t
    .scriptsFor(surface)
    .filter((script) => script.includes("memex-mobile-oauth-result"))
    .map((script) => {
      const raw = /JSON\.parse\('(.*)'\)/.exec(script)?.[1] ?? "";
      return JSON.parse(raw.replace(/\\(.)/g, "$1")) as MobileOAuthBridgeResult;
    });
const navigations = (t: Test) =>
  t
    .scriptsFor("main")
    .filter((script) => script.startsWith("window.location.assign("));
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};
/** Records the URL listeners; `fire` calls them as the OS would. */
const captureLinking = (t: Test) => {
  const listeners: ((url: string) => void)[] = [];
  const unsubscribe = vi.fn();
  vi.spyOn(t.app.services.nativeLinking, "subscribeToUrls").mockImplementation(
    (listener) => {
      listeners.push(listener);
      return unsubscribe;
    },
  );
  return {
    unsubscribe,
    listeners,
    fire: (url: string) => listeners.forEach((listener) => listener(url)),
  };
};
const services = (t: Test) => ({
  authorize: vi.spyOn(t.app.services.nativeOAuth, "requestAuthorizeUrl"),
  complete: vi.spyOn(t.app.services.nativeOAuth, "completeFromCallbackUrl"),
  browser: vi.spyOn(t.app.services.nativeAuthBrowser, "openAuthSession"),
});

describe("native OAuth from a web view request", () => {
  it("signs in through the system browser and answers the main view", async () => {
    const t = await setup();
    const s = services(t);
    s.authorize.mockResolvedValue(AUTHORIZE);
    s.browser.mockResolvedValue({ status: "success", url: NATIVE_CALLBACK });
    s.complete.mockResolvedValue(session);
    const initial = { ...t.logic.state };
    mainMessage(t, oauthRequest());
    await drain(t);
    expect(s.authorize.mock.calls).toEqual([
      [
        {
          provider: "google",
          callbackUrl: CALLBACK,
          scopes: "read",
          linkAccessToken: "link-1",
        },
      ],
    ]);
    expect(s.browser.mock.calls).toEqual([[AUTHORIZE, CALLBACK]]);
    expect(s.complete.mock.calls).toEqual([[NATIVE_CALLBACK]]);
    expect(auth(t).state.currentAuthSession).toEqual(session);
    expect(results(t)).toEqual([
      { requestId: "req-1", provider: "google", session },
    ]);
    expect(t.scriptsFor("main")[0]).toContain(`"${ORIGIN}"`);
    expect(t.logic.state).toEqual(initial);
  });

  it("ignores a request from another origin", async () => {
    const t = await setup();
    const s = services(t);
    mainMessage(t, oauthRequest(), OTHER_SITE);
    await drain(t);
    expect(s.authorize).not.toHaveBeenCalled();
    expect(t.webViewCalls).toEqual([]);
  });

  it("answers the auth view when the request comes from it", async () => {
    const t = await setup();
    const s = services(t);
    s.authorize.mockResolvedValue(AUTHORIZE);
    s.browser.mockResolvedValue({ status: "success", url: NATIVE_CALLBACK });
    s.complete.mockResolvedValue(session);
    await auth(t).setWebAuthState({ hasAuthSession: false });
    t.requireAuth("x");
    t.viewModel().handleAuthWebViewMessage(
      webViewMessage(`${ORIGIN}/auth`, oauthRequest()),
    );
    await drain(t);
    expect(results(t, "auth")).toEqual([
      { requestId: "req-1", provider: "google", session },
    ]);
    expect(results(t, "main")).toEqual([]);
  });

  it("uses a deep link when the browser result has no URL", async () => {
    const t = await setup({ initialize: false });
    const linking = captureLinking(t);
    await t.logic.initialize();
    const s = services(t);
    s.authorize.mockResolvedValue(AUTHORIZE);
    s.complete.mockResolvedValue(session);
    const opened = deferred<{ status: "cancelled" }>();
    s.browser.mockReturnValue(opened.promise);
    mainMessage(t, oauthRequest());
    await drain(t);
    linking.fire(NATIVE_CALLBACK);
    opened.resolve({ status: "cancelled" });
    await drain(t);
    expect(s.complete.mock.calls).toEqual([[NATIVE_CALLBACK]]);
    expect(results(t)).toEqual([
      { requestId: "req-1", provider: "google", session },
    ]);
    expect(linking.unsubscribe).toHaveBeenCalledTimes(1);
    expect(navigations(t)).toEqual([]);
  });

  it.each([
    [{ status: "cancelled" as const }, "OAuth login cancelled"],
    [{ status: "failed" as const }, "OAuth login failed"],
    [{ status: "success" as const }, "OAuth login failed"],
  ])("reports %j as an error", async (browserResult, error) => {
    const t = await setup();
    const s = services(t);
    s.authorize.mockResolvedValue(AUTHORIZE);
    s.browser.mockResolvedValue(browserResult);
    mainMessage(t, oauthRequest("apple"));
    await drain(t);
    expect(s.complete).not.toHaveBeenCalled();
    expect(results(t)).toEqual([
      { requestId: "req-1", provider: "apple", error },
    ]);
  });

  it("rejects a return URL that is not the app callback", async () => {
    const t = await setup();
    const s = services(t);
    mainMessage(
      t,
      oauthRequest("google", "req-1", "https://evil.example.com/cb"),
    );
    await drain(t);
    expect(s.authorize).not.toHaveBeenCalled();
    expect(results(t)).toEqual([
      {
        requestId: "req-1",
        provider: "google",
        error: "Unregistered mobile sign-in callback",
      },
    ]);
  });

  it("reports a failed authorize request and accepts the next request", async () => {
    const t = await setup();
    const s = services(t);
    s.authorize.mockRejectedValueOnce(new Error("no network"));
    mainMessage(t, oauthRequest());
    await drain(t);
    s.authorize.mockResolvedValue(AUTHORIZE);
    s.browser.mockResolvedValue({ status: "cancelled" });
    mainMessage(t, oauthRequest("google", "req-2"));
    await drain(t);
    expect(results(t)).toEqual([
      { requestId: "req-1", provider: "google", error: "no network" },
      {
        requestId: "req-2",
        provider: "google",
        error: "OAuth login cancelled",
      },
    ]);
  });

  it("reports a two-factor challenge and a plain failure", async () => {
    const t = await setup();
    const s = services(t);
    s.authorize.mockResolvedValue(AUTHORIZE);
    s.browser.mockResolvedValue({ status: "success", url: NATIVE_CALLBACK });
    s.complete.mockRejectedValueOnce(new OAuthTwoFactorRequired("challenge-1"));
    mainMessage(t, oauthRequest());
    await drain(t);
    s.complete.mockRejectedValueOnce("odd");
    mainMessage(t, oauthRequest("google", "req-2"));
    await drain(t);
    expect(results(t)).toEqual([
      { requestId: "req-1", provider: "google", challenge: "challenge-1" },
      { requestId: "req-2", provider: "google", error: "Sign-in failed" },
    ]);
    expect(auth(t).state.currentAuthSession).toBeNull();
  });

  it("refuses a second request while one is running", async () => {
    const t = await setup();
    const s = services(t);
    const browser = deferred<{ status: "cancelled" }>();
    s.authorize.mockResolvedValue(AUTHORIZE);
    s.browser.mockReturnValue(browser.promise);
    mainMessage(t, oauthRequest());
    await drain(t);
    mainMessage(t, oauthRequest("apple", "req-2"));
    expect(results(t)).toEqual([
      {
        requestId: "req-2",
        provider: "apple",
        error: "Another OAuth request is already in progress",
      },
    ]);
    expect(s.browser).toHaveBeenCalledTimes(1);
  });

  it("completes the session after cleanup but does not answer the page", async () => {
    const t = await setup();
    const s = services(t);
    const browser = deferred<{ status: "success"; url: string }>();
    s.authorize.mockResolvedValue(AUTHORIZE);
    s.browser.mockReturnValue(browser.promise);
    s.complete.mockResolvedValue(session);
    mainMessage(t, oauthRequest());
    await drain(t);
    await t.logic.cleanup();
    browser.resolve({ status: "success", url: NATIVE_CALLBACK });
    await drain(t);
    expect(s.complete.mock.calls).toEqual([[NATIVE_CALLBACK]]);
    expect(auth(t).state.currentAuthSession).toEqual(session);
    expect(results(t)).toEqual([]);
  });

  it("does not answer the page when cleanup comes while the session completes", async () => {
    const t = await setup();
    const s = services(t);
    const completion = deferred<AuthSessionPayload>();
    s.authorize.mockResolvedValue(AUTHORIZE);
    s.browser.mockResolvedValue({ status: "success", url: NATIVE_CALLBACK });
    s.complete.mockReturnValue(completion.promise);
    mainMessage(t, oauthRequest());
    await drain(t);
    await t.logic.cleanup();
    completion.reject(new Error("late"));
    await drain(t);
    expect(results(t)).toEqual([]);
  });

  it("does not open the browser when cleanup comes while the authorize URL loads", async () => {
    const t = await setup();
    const s = services(t);
    const authorize = deferred<string>();
    s.authorize.mockReturnValue(authorize.promise);
    mainMessage(t, oauthRequest());
    await t.logic.cleanup();
    authorize.resolve(AUTHORIZE);
    await drain(t);
    expect(s.browser).not.toHaveBeenCalled();
    expect(results(t)).toEqual([]);
  });
});

describe("OAuth overlay", () => {
  const openOverlay = async (t: Test, provider = "apple") => {
    switchToAndroid(t);
    const s = services(t);
    s.authorize.mockResolvedValue(AUTHORIZE);
    mainMessage(t, oauthRequest(provider));
    await drain(t);
    return s;
  };
  const overlay = {
    mode: "bridge",
    provider: "apple",
    requestId: "req-1",
    callbackUrl: CALLBACK,
    authorizeUrl: AUTHORIZE,
    targetSurface: "main",
    error: null,
  };

  it("ignores a queued link from the previous screen after restart", async () => {
    const t = await setup({ initialize: false });
    const linking = captureLinking(t);
    await t.logic.initialize();
    const [old] = linking.listeners;
    await t.logic.cleanup();
    await t.logic.initialize();
    const s = await openOverlay(t);
    s.complete.mockResolvedValue(session);
    const callback = NATIVE_CALLBACK.replace("google", "apple");
    old(callback);
    expect(s.complete).not.toHaveBeenCalled();
    expect(t.logic.state.oauthOverlayState).toEqual(overlay);
    linking.listeners[1](callback);
    await drain(t);
    expect(s.complete.mock.calls).toEqual([[callback]]);
    expect(results(t)).toEqual([
      { requestId: "req-1", provider: "apple", session },
    ]);
  });

  it("opens for an embedded provider instead of the browser", async () => {
    const t = await setup();
    const initial = { ...t.logic.state };
    const s = await openOverlay(t);
    expect(s.browser).not.toHaveBeenCalled();
    expect(t.logic.state).toEqual({ ...initial, oauthOverlayState: overlay });
    expect(t.viewModel().oauthOverlayState).toEqual(overlay);
    mainMessage(t, oauthRequest("apple", "req-2"));
    expect(results(t)).toEqual([
      {
        requestId: "req-2",
        provider: "apple",
        error: "Another OAuth request is already in progress",
      },
    ]);
  });

  it("uses the browser for Google on Android", async () => {
    const t = await setup();
    switchToAndroid(t);
    const s = services(t);
    s.authorize.mockResolvedValue(AUTHORIZE);
    s.browser.mockResolvedValue({ status: "cancelled" });
    mainMessage(t, oauthRequest("google"));
    await drain(t);
    expect(t.logic.state.oauthOverlayState).toBeNull();
    expect(s.browser).toHaveBeenCalledTimes(1);
  });

  it("completes the session and answers the requesting view at the callback", async () => {
    const t = await setup();
    const s = await openOverlay(t);
    s.complete.mockResolvedValue(session);
    const { handleOAuthOverlayShouldStartLoad } = t.viewModel();
    expect(handleOAuthOverlayShouldStartLoad(load(OTHER_SITE))).toBe(true);
    const callback = `${CALLBACK}#code=1`;
    expect(
      handleOAuthOverlayShouldStartLoad(load(callback, { isTopFrame: false })),
    ).toBe(true);
    expect(t.logic.state.oauthOverlayState).not.toBeNull();
    expect(
      handleOAuthOverlayShouldStartLoad(load(callback, { isTopFrame: true })),
    ).toBe(false);
    expect(t.logic.state.oauthOverlayState).toBeNull();
    await drain(t);
    expect(s.complete.mock.calls).toEqual([[callback]]);
    expect(results(t)).toEqual([
      { requestId: "req-1", provider: "apple", session },
    ]);
    mainMessage(t, oauthRequest("apple", "req-2"));
    expect(results(t)).toHaveLength(1);
  });

  it("answers with the failure and reports it unless it is a two-factor challenge", async () => {
    const t = await setup();
    const s = await openOverlay(t);
    const capture = vi.spyOn(t.app.services.errorHandling, "captureError");
    s.complete.mockRejectedValueOnce(new Error("bad code"));
    t.viewModel().handleOAuthOverlayShouldStartLoad(load(`${CALLBACK}?a=1`));
    await drain(t);
    expect(capture.mock.calls).toEqual([
      [
        new Error("bad code"),
        { context: "mobile-oauth:overlay-completion", errorClass: "yellow" },
      ],
    ]);
    mainMessage(t, oauthRequest("apple"));
    await drain(t);
    s.complete.mockRejectedValueOnce(new OAuthTwoFactorRequired("c-2"));
    t.viewModel().handleOAuthOverlayShouldStartLoad(load(`${CALLBACK}?a=2`));
    await drain(t);
    expect(capture).toHaveBeenCalledTimes(1);
    expect(results(t)).toEqual([
      { requestId: "req-1", provider: "apple", error: "bad code" },
      { requestId: "req-1", provider: "apple", challenge: "c-2" },
    ]);
  });

  it("still reports a failed completion after cleanup but does not answer", async () => {
    const t = await setup();
    const s = await openOverlay(t);
    const capture = vi.spyOn(t.app.services.errorHandling, "captureError");
    const completion = deferred<AuthSessionPayload>();
    s.complete.mockReturnValue(completion.promise);
    t.viewModel().handleOAuthOverlayShouldStartLoad(load(`${CALLBACK}?a=1`));
    await t.logic.cleanup();
    completion.reject(new Error("late failure"));
    await drain(t);
    expect(capture).toHaveBeenCalledTimes(1);
    expect(results(t)).toEqual([]);
  });

  it("answers the view with a cancel error when it closes", async () => {
    const t = await setup();
    await openOverlay(t);
    t.viewModel().handleOAuthOverlayError("page failed");
    expect(t.logic.state.oauthOverlayState).toEqual({
      ...overlay,
      error: "page failed",
    });
    t.viewModel().handleOAuthOverlayClose();
    expect(t.logic.state.oauthOverlayState).toBeNull();
    expect(results(t)).toEqual([
      { requestId: "req-1", provider: "apple", error: "OAuth login cancelled" },
    ]);
    t.viewModel().handleOAuthOverlayClose();
    t.viewModel().handleOAuthOverlayError("again");
    expect(t.logic.state.oauthOverlayState).toBeNull();
    expect(results(t)).toHaveLength(1);
  });
});
