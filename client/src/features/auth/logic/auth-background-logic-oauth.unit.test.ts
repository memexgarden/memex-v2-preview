import { afterEach, describe, expect, it, vi } from "vitest";
import { createInitialOnboardingPath } from "@app/common/features/core/utils/onboarding/onboarding-path";
import {
  authUser,
  createAuthBackground,
  newAuthUser,
  session,
  settle,
  userDoc,
} from "../utils/test-auth-background";
import { requestFromTab } from "../utils/test-auth-rpc";

const start = (provider: string, scopes?: string) =>
  `runtime.send ${JSON.stringify({ type: "MEMEX_OFFSCREEN_AUTH_START", provider, ...(scopes ? { scopes } : {}) })}`;
const result = {
  type: "MEMEX_OFFSCREEN_AUTH_RESULT",
  provider: "google",
  credential: session({ providerToken: "p" }),
} as const;
const idle = { pendingOAuthTabId: null, pendingOAuthProvider: null };

afterEach(() => {
  vi.useRealTimers();
});

/** An initialized extension background, with a sign-in that tab 42 asked for. */
async function requestFromTab42(
  options: Parameters<typeof createAuthBackground>[0] = {},
) {
  const t = createAuthBackground(options);
  await t.logic.initialize();
  t.takeTrace();
  const request = requestFromTab(t.logic, 42);
  const reply = request("requestOAuth", ["google", { scopes: "youtube" }]);
  await settle();
  return { ...t, request, reply };
}

describe("AuthBackgroundLogic provider requests in the extension", () => {
  it("signs in with the result of the offscreen page", async () => {
    const t = await requestFromTab42({ users: [userDoc("a")] });
    expect(t.takeTrace()).toEqual([
      "offscreen.ensure",
      start("google", "youtube"),
    ]);
    expect(t.logic.state).toMatchObject({
      pendingOAuthTabId: 42,
      pendingOAuthProvider: "google",
    });

    t.server.signInAs = authUser("a", { accessToken: "fresh" });
    expect(t.sendOAuthResult(result)).toEqual([false]);
    expect(t.logic.state).toMatchObject(idle);
    expect(await t.reply).toMatchObject({ result: { isNewUser: false } });
    expect(t.trace).toEqual([
      "auth.loginWithOAuth google",
      expect.stringMatching(
        /^function\.initialize-user .*"providerId":"google","providerToken":"p".*"accessToken":"fresh"/,
      ),
      "user.get a",
      'options.oauthSuccess 42 {"newUserLandingUrl":null}',
    ]);
  });

  it("sends a new account's tab to its start page", async () => {
    const t = await requestFromTab42({
      users: [userDoc("a", { onboardingPath: createInitialOnboardingPath() })],
    });
    t.takeTrace();
    t.server.signInAs = newAuthUser("a");
    t.sendOAuthResult(result);
    expect(await t.reply).toMatchObject({ result: { isNewUser: true } });
    const url = "http://127.0.0.1:54321/get-started";
    expect(t.trace.slice(-2)).toEqual([
      `tabs.update 42 {"url":"${url}"}`,
      `options.oauthSuccess 42 {"newUserLandingUrl":"${url}"}`,
    ]);
  });

  it("rejects the request when the sign-in fails", async () => {
    const t = await requestFromTab42();
    t.server.signInAs = authUser("a");
    t.sendOAuthResult(result);
    expect(await t.reply).toMatchObject({
      error: { message: "Failed to get user" },
    });
    // The ended request does not take a second result.
    t.sendOAuthResult(result);
    expect(t.trace.at(-1)).toBe(
      "log.error Received OAuth result but no pending request",
    );
  });

  it("passes an error of the offscreen page to the tab", async () => {
    const t = await requestFromTab42();
    t.takeTrace();
    t.sendOAuthResult({
      type: "MEMEX_OFFSCREEN_AUTH_ERROR",
      provider: "github",
      error: { message: "closed" },
    });
    expect(await t.reply).toMatchObject({
      error: { message: "closed" },
    });
    expect(t.trace).toEqual([
      "log.warn Received offscreen auth message for unexpected provider",
      "options.oauthError 42 github closed",
    ]);
    expect(t.logic.state).toMatchObject(idle);
  });

  it("cancels the earlier request when a new one starts", async () => {
    const t = await requestFromTab42();
    const second = t.request("requestOAuth", ["github"]);
    expect(await t.reply).toMatchObject({
      error: { message: "OAuth request cancelled" },
    });
    await settle();
    expect(t.logic.state.pendingOAuthProvider).toBe("github");
    await t.logic.confirmAuth();
    expect(await second).toMatchObject({ result: undefined });
  });

  it("ends the request when the offscreen page does not start", async () => {
    vi.useFakeTimers();
    const t = createAuthBackground();
    t.failures.set("runtime.send", new Error("no page"));
    await expect(t.logic.requestOAuth("google")).rejects.toThrow("no page");
    expect(t.trace.slice(-2)).toEqual([
      "log.error BACKGROUND: Error creating offscreen document",
      "log.error Error creating offscreen document",
    ]);
    expect(t.logic.state).toMatchObject(idle);
    expect(t.windowsOpened.handlers.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("brings the provider's popup to the front, once", async () => {
    const t = await requestFromTab42();
    t.takeTrace();
    t.windowsOpened.send({ id: 1, type: "normal" });
    t.windowsOpened.send({ id: 2, type: "popup" });
    t.windowsOpened.send({ id: 3, type: "popup" });
    expect(t.trace).toEqual([
      'windows.update 2 {"focused":true,"drawAttention":true}',
    ]);
  });

  it("stops waiting for the popup after 30 seconds", async () => {
    vi.useFakeTimers();
    const t = createAuthBackground();
    void t.logic.requestOAuth("google");
    await vi.advanceTimersByTimeAsync(29_999);
    expect(t.windowsOpened.handlers.size).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.windowsOpened.handlers.size).toBe(0);
  });

  it("tells the user to try again when the offscreen page gives no reason", async () => {
    const t = await requestFromTab42();
    t.sendOAuthResult({
      type: "MEMEX_OFFSCREEN_AUTH_ERROR",
      provider: "google",
      error: {},
    });
    expect(await t.reply).toMatchObject({
      error: { message: "The sign-in did not finish. Please try again." },
    });
  });

  it("ignores other messages, and the late result of an earlier request", async () => {
    const t = await requestFromTab42();
    const { requestId } = t.offscreen;
    const newer = t.request("requestOAuth", ["google"]);
    await settle();
    t.takeTrace();
    expect(t.runtimeMessages.send({ type: "OTHER" } as never)).toEqual([
      undefined,
    ]);
    t.sendOAuthResult({ ...result, requestId });
    await settle();
    expect(t.trace).toEqual([]);
    expect(t.logic.state.pendingOAuthProvider).toBe("google");

    t.server.users.set("a", userDoc("a"));
    t.server.signInAs = authUser("a");
    t.sendOAuthResult(result);
    expect(await newer).toMatchObject({ result: { isNewUser: false } });
  });

  it("signs in for a page outside a tab, and passes it an error", async () => {
    const t = createAuthBackground({ users: [userDoc("a")] });
    await t.logic.initialize();
    const failed = t.logic.requestOAuth("google");
    await settle();
    t.takeTrace();
    t.sendOAuthResult({
      type: "MEMEX_OFFSCREEN_AUTH_ERROR",
      provider: "google",
      error: { message: "closed" },
    });
    await expect(failed).rejects.toThrow("closed");

    const signedIn = t.logic.requestOAuth("google");
    await settle();
    t.server.signInAs = newAuthUser("a");
    t.sendOAuthResult(result);
    await expect(signedIn).resolves.toEqual({ isNewUser: true });
    expect(t.trace.filter((line) => /^(options|tabs)\./.test(line))).toEqual(
      [],
    );
  });
});

describe("AuthBackgroundLogic provider requests elsewhere", () => {
  it.each([{ isWebApp: true }, { isObsidian: true }])(
    "redirects the page to the provider (%o)",
    async (options) => {
      const t = createAuthBackground(options);
      await expect(t.logic.requestOAuth("google")).resolves.toEqual({
        url: "https://sign-in.example/google",
      });
      expect(t.trace).toEqual(["auth.signInWithOAuth google"]);
    },
  );

  it("links a provider to the session, and signs in without one", async () => {
    const t = createAuthBackground({
      isWebApp: true,
      signedInAs: authUser("a"),
    });
    await expect(t.logic.linkOAuthIdentity("github")).resolves.toEqual({
      url: "https://link.example/github",
    });
    t.server.authUser = null;
    await expect(t.logic.linkOAuthIdentity("github")).resolves.toEqual({
      url: "https://sign-in.example/github",
    });
  });
});
