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
    expect(t.runtimeMessages.send(result)).toEqual([false]);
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
    t.runtimeMessages.send(result);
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
    t.runtimeMessages.send(result);
    expect(await t.reply).toMatchObject({
      error: { message: "Failed to get user" },
    });
    // The ended request does not take a second result.
    t.runtimeMessages.send(result);
    expect(t.trace.at(-1)).toBe(
      "log.error Received OAuth result but no pending request",
    );
  });

  it("passes an error of the offscreen page to the tab", async () => {
    const t = await requestFromTab42();
    t.takeTrace();
    t.runtimeMessages.send({
      type: "MEMEX_OFFSCREEN_AUTH_ERROR",
      provider: "github",
      error: { message: "closed" },
    });
    expect(await t.reply).toMatchObject({
      error: { message: "Invalid response message structure" },
    });
    expect(t.trace).toEqual([
      "log.warn Received offscreen auth message for unexpected provider",
      "options.oauthError 42 github Invalid response message structure",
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

  it("ignores other messages, and results for a request without a tab", async () => {
    const t = createAuthBackground();
    await t.logic.initialize();
    void t.logic.requestOAuth("google");
    await settle();
    t.takeTrace();
    expect(t.runtimeMessages.send({ type: "OTHER" } as never)).toEqual([
      undefined,
    ]);
    t.runtimeMessages.send(result);
    await settle();
    expect(t.trace).toEqual([]);
    expect(t.logic.state.pendingOAuthProvider).toBe("google");
  });
});

describe("AuthBackgroundLogic provider requests that end late", () => {
  /** Tab 42 has a result, and its sign-in waits for the stored user. */
  async function signInWithHeldUser() {
    const t = await requestFromTab42({ users: [userDoc("a"), userDoc("b")] });
    t.server.signInAs = authUser("a");
    const release = t.hold("user.get");
    t.runtimeMessages.send(result);
    await settle();
    expect(t.trace.at(-1)).toBe("user.get a");
    t.takeTrace();
    return { ...t, release };
  }
  const pagesTold = (t: { trace: string[] }) =>
    t.trace.filter((line) => /^(options|tabs)\./.test(line));

  it("does not answer a newer request with an older sign-in", async () => {
    const t = await signInWithHeldUser();
    const second = t.request("requestOAuth", ["github"]);
    expect(await t.reply).toMatchObject({
      error: { message: "OAuth request cancelled" },
    });
    t.release();
    await settle();
    expect(pagesTold(t)).toEqual([]);
    expect(t.logic.state.pendingOAuthProvider).toBe("github");

    t.server.signInAs = authUser("b");
    t.runtimeMessages.send({ ...result, provider: "github" });
    expect(await second).toMatchObject({ result: { isNewUser: false } });
    expect(pagesTold(t)).toHaveLength(1);
  });

  it.each([
    {
      change: "another account signs in",
      apply: (t: Awaited<ReturnType<typeof signInWithHeldUser>>) =>
        t.authListeners.send(authUser("b")),
    },
    {
      change: "the user signs out",
      apply: (t: Awaited<ReturnType<typeof signInWithHeldUser>>) =>
        t.logic.signOut(),
    },
  ])("tells no page of a sign-in when $change first", async ({ apply }) => {
    const t = await signInWithHeldUser();
    await apply(t);
    t.release();
    expect(await t.reply).toMatchObject({
      error: { message: "Your account changed." },
    });
    expect(pagesTold(t)).toEqual([]);
  });

  it("keeps an answer that comes before the offscreen page confirms its start", async () => {
    const t = createAuthBackground({ users: [userDoc("a")] });
    await t.logic.initialize();
    const release = t.hold("runtime.send");
    const reply = requestFromTab(t.logic, 42)("requestOAuth", ["google"]);
    await settle();
    t.server.signInAs = authUser("a");
    t.runtimeMessages.send(result);
    await settle();
    release();
    expect(await reply).toMatchObject({ result: { isNewUser: false } });
  });

  it("keeps the newer request when the start of the older one fails", async () => {
    const t = createAuthBackground({ users: [userDoc("a")] });
    await t.logic.initialize();
    const request = requestFromTab(t.logic, 42);
    const failOlder = t.hold("offscreen.ensure");
    const older = request("requestOAuth", ["google"]);
    await settle();
    const startNewer = t.hold("offscreen.ensure");
    const newer = request("requestOAuth", ["github"]);
    await settle();
    t.failures.set("offscreen.ensure", new Error("no page"));
    failOlder();
    expect(await older).toHaveProperty("error");
    await settle();
    t.failures.clear();
    startNewer();
    await settle();
    expect(t.logic.state).toMatchObject({
      pendingOAuthTabId: 42,
      pendingOAuthProvider: "github",
    });
    t.server.signInAs = authUser("a");
    t.runtimeMessages.send({ ...result, provider: "github" });
    expect(await newer).toMatchObject({ result: { isNewUser: false } });
  });

  it("reports an error that its tab cannot take", async () => {
    const t = await requestFromTab42();
    t.failures.set("options.oauthError", new Error("no tab"));
    t.runtimeMessages.send({
      type: "MEMEX_OFFSCREEN_AUTH_ERROR",
      provider: "google",
      error: { message: "closed" },
    });
    expect(await t.reply).toHaveProperty("error");
    await settle();
    expect(t.trace.at(-1)).toBe(
      "log.error Failed to send an OAuth error to its tab",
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
