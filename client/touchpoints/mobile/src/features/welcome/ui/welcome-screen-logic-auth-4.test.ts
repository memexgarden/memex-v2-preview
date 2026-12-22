import { afterEach, describe, expect, it, vi } from "vitest";
import type { WebViewNavigation } from "react-native-webview";
import type { ShouldStartLoadRequest } from "react-native-webview/lib/WebViewTypes";
import type { MobileOAuthBridgeResult } from "@app/common/features/auth/mobile-oauth-bridge";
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
const AUTH_URL = `${ORIGIN}/auth?mobileApp=1&mobilePlatform=ios&mobileOauthCallbackUrl=memex%3A%2F%2Fauth%2Fcallback`;
const RESUME_PAGE = `${AUTH_URL}&resumeNativeOAuth=1`;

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
const nav = (url: string) => ({ url }) as unknown as WebViewNavigation;
const load = (url: string, extra: object = {}) =>
  ({ url, ...extra }) as unknown as ShouldStartLoadRequest;
const mainMessage = (t: Test, data: unknown, url = `${ORIGIN}/dashboard`) =>
  t.viewModel().handleWebViewMessage(webViewMessage(url, data));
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
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
};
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
    fire: (url: string) => listeners.forEach((listener) => listener(url)),
  };
};
const services = (t: Test) => ({
  authorize: vi.spyOn(t.app.services.nativeOAuth, "requestAuthorizeUrl"),
  complete: vi.spyOn(t.app.services.nativeOAuth, "completeFromCallbackUrl"),
  browser: vi.spyOn(t.app.services.nativeAuthBrowser, "openAuthSession"),
});
const resume = (t: Test, url?: string) =>
  mainMessage(t, { type: "MEMEX_MOBILE_OAUTH_RESUME" }, url);
const ready = (t: Test) =>
  mainMessage(t, { type: "MEMEX_MOBILE_WEBVIEW_READY", surface: "dashboard" });
/** A Logic that records the URL listeners, started as the screen starts. */
const setupLinked = async (inputs: Parameters<typeof setup>[0] = {}) => {
  const t = await setup({ ...inputs, initialize: false });
  const linking = captureLinking(t);
  await t.logic.initialize();
  await t.flush();
  return { t, ...linking };
};

describe("OAuth fallback sign in", () => {
  const start = (t: Test, authorizeUrl = `${AUTHORIZE}`) =>
    t.logic.operations.runNativeOAuthFallback({
      authorizeUrl,
      provider: "google",
    });

  it("opens the browser and sends the main view to the completion page", async () => {
    const t = await setup();
    const s = services(t);
    s.authorize.mockResolvedValue("https://auth.example.com/real");
    s.browser.mockResolvedValue({ status: "success", url: NATIVE_CALLBACK });
    const initial = { ...t.logic.state };
    await start(t);
    expect(s.authorize.mock.calls).toEqual([
      [{ provider: "google", callbackUrl: CALLBACK, scopes: "read write" }],
    ]);
    expect(s.browser.mock.calls).toEqual([
      ["https://auth.example.com/real", CALLBACK],
    ]);
    expect(navigations(t)).toEqual([
      `window.location.assign(${JSON.stringify(RESUME_PAGE)}); true;`,
    ]);
    expect(t.logic.state).toEqual(initial);
    expect(s.complete).not.toHaveBeenCalled();
  });

  it("passes only the error of a callback that did not start in the app", async () => {
    const t = await setup();
    const s = services(t);
    s.authorize.mockResolvedValue(AUTHORIZE);
    s.browser.mockResolvedValue({
      status: "success",
      url: `${CALLBACK}?error=access_denied&code=stolen`,
    });
    await start(t);
    const [script] = navigations(t);
    expect(script).toContain("error=access_denied");
    expect(script).not.toContain("code=stolen");
    expect(script).not.toContain("resumeNativeOAuth");
  });

  it("stays on the page when the browser gives no URL and allows a new start", async () => {
    const t = await setup();
    const s = services(t);
    s.authorize.mockResolvedValue(AUTHORIZE);
    s.browser.mockResolvedValue({ status: "cancelled" });
    await start(t);
    await start(t);
    expect(s.browser).toHaveBeenCalledTimes(2);
    expect(navigations(t)).toEqual([]);
  });

  it("ignores a start while another one runs", async () => {
    const t = await setup();
    const s = services(t);
    const browser = deferred<{ status: "cancelled" }>();
    s.authorize.mockResolvedValue(AUTHORIZE);
    s.browser.mockReturnValue(browser.promise);
    const first = start(t);
    await drain(t);
    await start(t);
    expect(s.authorize).toHaveBeenCalledTimes(1);
    browser.resolve({ status: "cancelled" });
    await first;
  });

  it("reports a failed authorize request and returns to the page with an error", async () => {
    const t = await setup();
    const s = services(t);
    const capture = vi.spyOn(t.app.services.errorHandling, "captureError");
    s.authorize.mockRejectedValue(new Error("down"));
    await start(t);
    expect(capture.mock.calls).toEqual([
      [
        new Error("down"),
        { context: "Start mobile sign-in", errorClass: "yellow" },
      ],
    ]);
    const [script] = navigations(t);
    expect(script).toContain("error_description=Could+not+start+sign-in");
    expect(s.browser).not.toHaveBeenCalled();
  });

  it("opens the overlay in fallback mode for an embedded provider", async () => {
    const t = await setup();
    switchToAndroid(t);
    services(t).authorize.mockResolvedValue(AUTHORIZE);
    const initial = { ...t.logic.state };
    await t.logic.operations.runNativeOAuthFallback({
      authorizeUrl: AUTHORIZE,
      provider: "twitter",
    });
    const overlay = {
      mode: "fallback",
      provider: "twitter",
      callbackUrl: CALLBACK,
      authorizeUrl: AUTHORIZE,
      targetSurface: "main",
      error: null,
    };
    expect(t.logic.state).toEqual({ ...initial, oauthOverlayState: overlay });
    t.viewModel().handleOAuthOverlayClose();
    expect(t.logic.state).toEqual(initial);
    expect(results(t)).toEqual([]);
    await t.logic.operations.runNativeOAuthFallback({
      authorizeUrl: AUTHORIZE,
      provider: "twitter",
    });
    expect(
      t.viewModel().handleOAuthOverlayShouldStartLoad(load(NATIVE_CALLBACK)),
    ).toBe(false);
    expect(t.logic.state).toEqual(initial);
    expect(navigations(t)).toEqual([
      `window.location.assign(${JSON.stringify(RESUME_PAGE.replace("ios", "android"))}); true;`,
    ]);
  });

  it("does not navigate when cleanup comes while the browser is open", async () => {
    const t = await setup();
    const s = services(t);
    const browser = deferred<{ status: "success"; url: string }>();
    s.authorize.mockResolvedValue(AUTHORIZE);
    s.browser.mockReturnValue(browser.promise);
    const linking = captureLinking(t);
    const running = start(t);
    await drain(t);
    await t.logic.cleanup();
    browser.resolve({ status: "success", url: NATIVE_CALLBACK });
    await running;
    expect(navigations(t)).toEqual([]);
    expect(linking.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it("resumes the browser result when the Logic initializes again after cleanup", async () => {
    const t = await setup();
    const s = services(t);
    const browser = deferred<{ status: "success"; url: string }>();
    s.authorize.mockResolvedValue(AUTHORIZE);
    s.browser.mockReturnValue(browser.promise);
    const running = start(t);
    await drain(t);
    await t.logic.cleanup();
    await t.logic.initialize();
    browser.resolve({ status: "success", url: NATIVE_CALLBACK });
    await running;
    await drain(t);
    expect(navigations(t)).toEqual([
      `window.location.assign(${JSON.stringify(RESUME_PAGE)}); true;`,
    ]);
  });

  it("does not open the browser when cleanup comes while the URL loads", async () => {
    const t = await setup();
    const s = services(t);
    const authorize = deferred<string>();
    s.authorize.mockReturnValue(authorize.promise);
    const running = start(t);
    await t.logic.cleanup();
    authorize.resolve(AUTHORIZE);
    await running;
    expect(s.browser).not.toHaveBeenCalled();
    expect(navigations(t)).toEqual([]);
  });
});

describe("OAuth callback URLs", () => {
  it("ignores URLs that are not the app callback", async () => {
    const { t, fire } = await setupLinked();
    const initial = { ...t.logic.state };
    fire("other://auth/callback?memex_native_oauth=1");
    fire("https://example.com/auth/callback");
    expect(t.logic.operations.handleIncomingOAuthCallbackUrl("other://x")).toBe(
      false,
    );
    expect(t.logic.state).toEqual(initial);
    expect(t.webViewCalls).toEqual([]);
  });

  it("drops a callback that did not start in the app", async () => {
    const { t, fire } = await setupLinked();
    const initial = { ...t.logic.state };
    fire(`${CALLBACK}?code=1`);
    expect(
      t.logic.operations.handleIncomingOAuthCallbackUrl(`${CALLBACK}?code=1`),
    ).toBe(true);
    expect(t.logic.state).toEqual(initial);
    expect(t.webViewCalls).toEqual([]);
  });

  it("opens the completion page when the main view is not loaded", async () => {
    const { t, fire } = await setupLinked();
    const initial = { ...t.logic.state };
    fire(NATIVE_CALLBACK);
    expect(t.logic.state).toEqual({
      ...initial,
      currentWebViewUrl: RESUME_PAGE,
    });
    expect(t.webViewCalls).toEqual([]);
  });

  it("navigates a loaded main view and handles each URL once", async () => {
    const { t, fire } = await setupLinked();
    ready(t);
    const initial = { ...t.logic.state };
    fire(NATIVE_CALLBACK);
    fire(NATIVE_CALLBACK);
    expect(navigations(t)).toEqual([
      `window.location.assign(${JSON.stringify(RESUME_PAGE)}); true;`,
    ]);
    expect(
      t.logic.operations.handleIncomingOAuthCallbackUrl(NATIVE_CALLBACK),
    ).toBe(true);
    expect(t.logic.state).toEqual(initial);
    fire(`${NATIVE_CALLBACK}&n=2`);
    expect(navigations(t)).toHaveLength(2);
  });

  it("never reports a pending external sign in", async () => {
    const t = await setup();
    expect(
      t.logic.operations.handlePendingExternalOAuthCallback(NATIVE_CALLBACK),
    ).toBe(false);
    expect(t.webViewCalls).toEqual([]);
  });

  it("gives the callback to an open overlay", async () => {
    const { t, fire } = await setupLinked();
    switchToAndroid(t);
    const s = services(t);
    s.authorize.mockResolvedValue(AUTHORIZE);
    s.complete.mockResolvedValue(session);
    mainMessage(t, {
      type: "MEMEX_MOBILE_OAUTH_REQUEST",
      provider: "apple",
      requestId: "req-9",
      returnUrl: CALLBACK,
    });
    await drain(t);
    expect(t.logic.state.oauthOverlayState?.requestId).toBe("req-9");
    const callback = `${CALLBACK}?memex_native_oauth=1&memex_native_provider=apple`;
    fire(callback);
    expect(t.logic.state.oauthOverlayState).toBeNull();
    await drain(t);
    expect(s.complete.mock.calls).toEqual([[callback]]);
    expect(results(t)).toEqual([
      { requestId: "req-9", provider: "apple", session },
    ]);
    expect(navigations(t)).toEqual([]);
  });
});

describe("OAuth resume after the callback", () => {
  it("completes the sign in once for the page that asks", async () => {
    const { t, fire } = await setupLinked();
    const s = services(t);
    s.complete.mockResolvedValue(session);
    fire(NATIVE_CALLBACK);
    resume(t);
    await drain(t);
    resume(t);
    await drain(t);
    expect(s.complete.mock.calls).toEqual([[NATIVE_CALLBACK]]);
    expect(auth(t).state.currentAuthSession).toEqual(session);
    expect(results(t)).toEqual([
      { requestId: "", provider: "google", resumed: true, session },
    ]);
    expect(t.scriptsFor("main")[0]).toContain('"/auth"');
  });

  it("reports a failed resume to the page", async () => {
    const { t, fire } = await setupLinked();
    services(t).complete.mockRejectedValue(new Error("expired"));
    fire(NATIVE_CALLBACK);
    resume(t);
    await drain(t);
    expect(results(t)).toEqual([
      { requestId: "", provider: "google", resumed: true, error: "expired" },
    ]);
  });

  it.each([
    [
      "a page that is not the resume page",
      `${ORIGIN}/dashboard`,
      NATIVE_CALLBACK,
    ],
    ["an auth page without the resume flag", `${ORIGIN}/auth`, NATIVE_CALLBACK],
    [
      "another provider",
      RESUME_PAGE,
      `${CALLBACK}?memex_native_oauth=1&memex_native_provider=evil`,
    ],
  ])("does nothing for %s", async (_name, pageUrl, callback) => {
    const { t, fire } = await setupLinked();
    const s = services(t);
    ready(t);
    fire(callback);
    t.viewModel().handleNavigationStateChange(nav(pageUrl));
    resume(t);
    await drain(t);
    expect(s.complete).not.toHaveBeenCalled();
    expect(results(t)).toEqual([]);
  });

  it("ignores a resume message from another origin", async () => {
    const { t, fire } = await setupLinked();
    const s = services(t);
    fire(NATIVE_CALLBACK);
    resume(t, OTHER_SITE);
    await drain(t);
    expect(s.complete).not.toHaveBeenCalled();
    resume(t);
    await drain(t);
    expect(s.complete).toHaveBeenCalledTimes(1);
  });

  it("does not answer the page when cleanup comes while the session completes", async () => {
    const { t, fire } = await setupLinked();
    const completion = deferred<AuthSessionPayload>();
    services(t).complete.mockReturnValue(completion.promise);
    fire(NATIVE_CALLBACK);
    resume(t);
    await drain(t);
    await t.logic.cleanup();
    completion.resolve(session);
    await drain(t);
    expect(results(t)).toEqual([]);
    expect(auth(t).state.currentAuthSession).toEqual(session);
  });
});

describe("initial OAuth callback input", () => {
  it.each([
    ["search param", { searchParams: { oauthCallbackUrl: NATIVE_CALLBACK } }],
    ["current app URL", { currentAppUrl: NATIVE_CALLBACK }],
  ])("starts on the completion page from the %s", async (_name, inputs) => {
    const { t, fire } = await setupLinked({ inputs });
    const s = services(t);
    s.complete.mockResolvedValue(session);
    expect(t.logic.state.currentWebViewUrl).toBe(RESUME_PAGE);
    fire(NATIVE_CALLBACK);
    await drain(t);
    expect(navigations(t)).toEqual([]);
    resume(t);
    await drain(t);
    expect(s.complete.mock.calls).toEqual([[NATIVE_CALLBACK]]);
    expect(results(t)).toEqual([
      { requestId: "", provider: "google", resumed: true, session },
    ]);
  });

  it("marks a changed input callback as handled without replaying it", async () => {
    const { t } = await setupLinked({
      inputs: { searchParams: { oauthCallbackUrl: NATIVE_CALLBACK } },
    });
    ready(t);
    t.logic.receiveInputs(
      t.nextInputs({
        searchParams: { oauthCallbackUrl: `${NATIVE_CALLBACK}&n=2` },
      }),
    );
    await drain(t);
    expect(navigations(t)).toEqual([]);
  });

  it("replays the input callback after another callback replaced it", async () => {
    const { t, fire } = await setupLinked({
      inputs: { searchParams: { oauthCallbackUrl: NATIVE_CALLBACK } },
    });
    const other = `${CALLBACK}?memex_native_oauth=1&memex_native_provider=apple`;
    fire(other);
    expect(navigations(t)).toEqual([]);
    ready(t);
    await drain(t);
    expect(navigations(t)).toEqual([
      `window.location.assign(${JSON.stringify(RESUME_PAGE)}); true;`,
    ]);
  });
});
