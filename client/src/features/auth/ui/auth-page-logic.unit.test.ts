// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://app.example.com/" }
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { deferred } from "./test-auth-form-logic";
import {
  closeAuthPages,
  createAuthPageLogic,
  stubLocationReplace,
} from "./test-auth-page-logic";

const setup = vi.hoisted(() => ({
  publicOrigin: "https://app.example.com",
  instance: null as null | {
    publicOrigin: string;
    capabilities: { oauthProviders?: string[] };
  },
  setupState: vi.fn(),
  createSetupAdmin: vi.fn(),
}));

vi.mock("@/features/core/utils/api-url", async (importActual) => ({
  ...(await importActual<object>()),
  getClientPublicEndpoints: () => ({
    publicOrigin: setup.publicOrigin,
    authUrl: `${setup.publicOrigin}/auth`,
    providerRuntimeUrl: "https://provider.example.com",
  }),
  getMemexWebRuntimeConfig: () => setup.instance,
}));

const toastAdd = vi.hoisted(() => vi.fn());
vi.mock("@/features/core/ui/coss/toast", () => ({
  toastManager: { add: toastAdd },
}));

beforeEach(() => {
  setup.publicOrigin = "https://app.example.com";
  setup.instance = null;
  setup.setupState.mockReset();
  setup.createSetupAdmin.mockReset();
  toastAdd.mockReset();
});

afterEach(async () => {
  await closeAuthPages();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
  window.history.replaceState(null, "", "/");
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("auth page email sign-in", () => {
  it("converts an anonymous user at sign-up only", async () => {
    const { logic, auth, postMessage } = createAuthPageLogic();
    const { authService } = logic.getAuthPageProps();
    auth.getCurrentAuthUser.mockResolvedValue({ isAnonymous: true });

    expect(
      await authService.authWithEmailAndPassword("a@b.c", "secret", "signup"),
    ).toEqual({ isNewUser: true, user: { isNewUser: true } });
    await authService.authWithEmailAndPassword("a@b.c", "secret", "login");

    expect(
      auth.convertAnonymousUserWithEmailAndPassword,
    ).toHaveBeenCalledExactlyOnceWith("a@b.c", "secret");
    expect(auth.authWithEmailAndPassword).toHaveBeenCalledExactlyOnceWith(
      "a@b.c",
      "secret",
      "login",
    );
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("gives the new session to the native app, also after the page closed", async () => {
    const page = createAuthPageLogic({ hasNativeOAuth: true });
    const refreshed = deferred<{ accessToken: string }>();
    page.auth.refreshIdToken.mockReturnValueOnce(refreshed.promise);
    await page.logic.initialize();
    const signingIn = page.logic
      .getAuthPageProps()
      .authService.authWithEmailAndPassword("a@b.c", "secret", "login");
    await vi.waitFor(() =>
      expect(page.auth.refreshIdToken).toHaveBeenCalledOnce(),
    );

    await page.logic.cleanup();
    refreshed.resolve({ accessToken: "access-2" });
    await signingIn;

    expect(page.nativeMessages()).toEqual([
      expect.objectContaining({ session: { accessToken: "access-2" } }),
    ]);
  });

  it("reports a failed sign-in once, also after the page closed", async () => {
    const { logic, auth, captureError } = createAuthPageLogic();
    const answer = deferred<{ isNewUser: boolean }>();
    auth.authWithEmailAndPassword.mockReturnValueOnce(answer.promise);
    const signingIn = logic
      .getAuthPageProps()
      .authService.authWithEmailAndPassword("a@b.c", "secret", "login");
    await vi.waitFor(() =>
      expect(auth.authWithEmailAndPassword).toHaveBeenCalledOnce(),
    );
    await logic.cleanup();
    const error = new Error("offline");
    answer.reject(error);

    await expect(signingIn).rejects.toBe(error);
    expect(captureError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ type: "captureError", error }),
    );
  });
});

describe("auth page provider sign-in", () => {
  it("links the provider to an anonymous user, or requests a sign-in", async () => {
    const { logic, auth } = createAuthPageLogic();
    const { authService } = logic.getAuthPageProps();
    const options = { redirectTo: "https://app.example.com/" };
    expect(await authService.signInWithOAuth("github")).toBeUndefined();
    expect(auth.requestOAuth).toHaveBeenCalledExactlyOnceWith(
      "github",
      options,
      { timeoutMs: 0 },
    );

    auth.getCurrentAuthUser.mockResolvedValue({ uid: "1", isAnonymous: true });
    auth.linkOAuthIdentity.mockResolvedValue({ isNewUser: true, uid: "1" });
    expect(await authService.signInWithOAuth("github")).toEqual({
      isNewUser: true,
    });
    expect(auth.linkOAuthIdentity).toHaveBeenCalledExactlyOnceWith(
      "github",
      { ...options, userId: "1" },
      { timeoutMs: 0 },
    );
  });

  it("starts no provider request after the page closed", async () => {
    const { logic, auth } = createAuthPageLogic();
    const user = deferred<unknown>();
    auth.getCurrentAuthUser.mockReturnValue(user.promise);
    await logic.initialize();
    const { authService } = logic.getAuthPageProps();
    const attempts = Promise.allSettled([
      authService.signInWithOAuth("github"),
      authService.getSubscriptionLoginUrl!("chatgpt"),
    ]);

    await logic.cleanup();
    user.resolve(null);

    expect((await attempts).map((attempt) => attempt.status)).toEqual([
      "rejected",
      "rejected",
    ]);
    expect(auth.requestOAuth).not.toHaveBeenCalled();
  });

  it("asks for the login address without a redirect", async () => {
    const { logic, auth } = createAuthPageLogic();
    const { authService } = logic.getAuthPageProps();
    auth.requestOAuth.mockResolvedValueOnce({ url: "https://login" });

    expect(await authService.getSubscriptionLoginUrl!("chatgpt")).toBe(
      "https://login",
    );
    expect(auth.requestOAuth).toHaveBeenCalledExactlyOnceWith(
      "chatgpt",
      expect.objectContaining({ skipBrowserRedirect: true }),
      { timeoutMs: 0 },
    );

    auth.getCurrentAuthUser.mockResolvedValue({ isAnonymous: true });
    await expect(
      authService.getSubscriptionLoginUrl!("chatgpt"),
    ).rejects.toThrow("Could not start the sign-in. Please try again.");
    expect(auth.linkOAuthIdentity).toHaveBeenCalledOnce();
  });

  it("has no login address outside the web app or with the hosted popup", async () => {
    const outside = createAuthPageLogic({ isWebApp: false });
    setup.publicOrigin = "https://hosted.example.org";
    const popup = createAuthPageLogic();

    for (const { logic, auth } of [outside, popup]) {
      const { authService } = logic.getAuthPageProps();
      expect(await authService.getSubscriptionLoginUrl!("chatgpt")).toBeNull();
      expect(auth.requestOAuth).not.toHaveBeenCalled();
    }
  });

  it("makes one login service for each offered subscription provider", () => {
    const { logic, subscriptionLogins } = createAuthPageLogic({
      subscriptionOAuthProviders: ["chatgpt", "grok"],
    });
    const props = logic.getAuthPageProps();

    expect(props.chatgptLogin).toBeDefined();
    expect(props.claudeLogin).toBeUndefined();
    expect(props.grokLogin).toBeDefined();
    expect(logic.getAuthPageProps().chatgptLogin).toBe(props.chatgptLogin);
    const deps = { origin: "https://provider.example.com" };
    expect(
      subscriptionLogins.createChatgptLogin,
    ).toHaveBeenCalledExactlyOnceWith(deps);
    expect(subscriptionLogins.createClaudeLogin).not.toHaveBeenCalled();
    expect(subscriptionLogins.createGrokLogin).toHaveBeenCalledExactlyOnceWith(
      deps,
    );
  });
});

describe("auth page preflight", () => {
  it("waits for an installed extension and forwards its events", async () => {
    const page = createAuthPageLogic();
    await page.logic.getAuthPageProps().preflight!
      .waitForExtensionSyncIfInstalled!();
    expect(page.auth.waitForSync).not.toHaveBeenCalled();

    const marker = document.createElement("div");
    marker.id = "memex-installed";
    document.body.append(marker);
    const preflight = page.logic.getAuthPageProps().preflight!;
    expect(preflight.hasInstalledExtension).toBe(true);
    await preflight.waitForExtensionSyncIfInstalled!();
    expect(page.auth.waitForSync).toHaveBeenCalledOnce();

    const onMigration = vi.fn();
    const onSession = vi.fn();
    const stop = preflight.subscribeMigrationState!(onMigration);
    preflight.subscribeAuthState!(onSession);
    page.emitAuthEvent({ type: "migrationStateChanged", state: "migrating" });
    page.emitAuthEvent({ type: "authStateChanged", hasAuthSession: true });
    stop();
    page.emitAuthEvent({ type: "migrationStateChanged", state: "complete" });
    expect(onMigration.mock.calls).toEqual([["migrating"]]);
    expect(onSession.mock.calls).toEqual([[true]]);
  });

  it("has no preflight inside the native app", () => {
    const props = createAuthPageLogic({
      hasNativeOAuth: true,
    }).logic.getAuthPageProps();

    expect(props.preflight).toBeUndefined();
    expect(props).toMatchObject({
      oauthMode: "mobile-bridge",
      disableSuccessState: true,
    });
  });
});

describe("auth page admin setup", () => {
  const instanceOrigin = "https://instance.example.com";

  it("exists only on a self-hosted instance", () => {
    expect(
      createAuthPageLogic().logic.getAuthPageProps().instanceAdminSetup,
    ).toBeUndefined();
  });

  it("reads the setup state and creates the account of this instance", async () => {
    setup.instance = { publicOrigin: instanceOrigin, capabilities: {} };
    setup.setupState.mockReturnValue(Effect.succeed({ needsAdmin: true }));
    setup.createSetupAdmin.mockReturnValue(Effect.void);
    const { logic } = createAuthPageLogic({ adminUpdate: setup });
    const { instanceAdminSetup } = logic.getAuthPageProps();

    expect(await instanceAdminSetup!.needsAdmin()).toBe(true);
    expect(setup.setupState).toHaveBeenCalledExactlyOnceWith(instanceOrigin);
    await instanceAdminSetup!.createAdmin("a@b.c", "secret");
    expect(setup.createSetupAdmin).toHaveBeenCalledExactlyOnceWith({
      publicOrigin: instanceOrigin,
      email: "a@b.c",
      password: "secret",
    });
  });

  it("reports failures, but not a setup read that the closed page stopped", async () => {
    setup.instance = { publicOrigin: instanceOrigin, capabilities: {} };
    setup.setupState.mockReturnValue(Effect.fail(new Error("Offline")));
    setup.createSetupAdmin.mockReturnValue(Effect.fail("Refused"));
    const { logic, captureError } = createAuthPageLogic({
      adminUpdate: setup,
    });
    const { instanceAdminSetup } = logic.getAuthPageProps();
    await logic.initialize();

    await expect(instanceAdminSetup!.needsAdmin()).rejects.toThrow("Offline");
    await expect(instanceAdminSetup!.createAdmin("a", "b")).rejects.toBe(
      "Refused",
    );
    await logic.cleanup();
    await expect(instanceAdminSetup!.needsAdmin()).rejects.toMatchObject({
      name: "AbortError",
    });

    expect(captureError.mock.calls.map(([event]) => event)).toEqual([
      {
        type: "captureError",
        error: new Error("Offline"),
        options: { context: "Load instance setup state", errorClass: "yellow" },
      },
      {
        type: "captureError",
        error: new Error("Refused"),
        options: {
          context: "Create instance admin account",
          errorClass: "yellow",
        },
      },
    ]);
  });
});

describe("auth page theme and support chat", () => {
  it("follows the theme preference until the page closes", async () => {
    const page = createAuthPageLogic();
    await page.logic.initialize();
    expect(page.logic.state.themePreference).toBe("dark");

    page.themePreference.state.colorThemePreference = undefined;
    page.emitThemeChange();
    expect(page.logic.state.themePreference).toBe("system");

    page.logic.selectThemePreference("light");
    expect(page.themePreference.setPreference).toHaveBeenCalledExactlyOnceWith(
      "light",
    );
  });

  it.each([false, true])(
    "reports chat failure (restart: %s)",
    async (restart) => {
      const { logic, openSupportChat, captureError } = createAuthPageLogic();
      const failure = new Error("Blocked");
      const chat = deferred();
      openSupportChat.mockReturnValue(chat.promise);
      await logic.initialize();
      const result = logic.getAuthPageProps().onHelpClick!(
        document.createElement("button"),
      );
      if (restart) {
        await logic.cleanup();
        await logic.initialize();
      }
      chat.reject(failure);
      await expect(result).rejects.toBe(failure);
      expect(captureError).toHaveBeenCalledExactlyOnceWith({
        type: "captureError",
        error: failure,
        options: { context: "Failed to open help chat", errorClass: "yellow" },
      });
      if (restart) {
        expect(toastAdd).not.toHaveBeenCalled();
      } else {
        expect(logic.state.supportChatState).toBe("error");
        expect(toastAdd).toHaveBeenCalledExactlyOnceWith({
          type: "error",
          title: "Could not open support chat",
        });
      }
    },
  );
});

describe("hosted popup", () => {
  const openPopup = () => ({ closed: false, close: vi.fn() });
  const popupPage = () => {
    setup.publicOrigin = "https://hosted.example.org";
    return createAuthPageLogic();
  };
  const reply = (source: unknown, requestId: string, origin?: string) =>
    window.dispatchEvent(
      new MessageEvent("message", {
        origin: origin ?? setup.publicOrigin,
        source: source as never,
        data: {
          type: "MEMEX_AUTH_TOKEN",
          requestId,
          session: { accessToken: "a" },
        },
      }),
    );

  it("signs in with the session that the trusted popup returns", async () => {
    const popup = openPopup();
    const open = vi.spyOn(window, "open").mockReturnValue(popup as never);
    const { logic, auth } = popupPage();
    const signingIn = logic
      .getAuthPageProps()
      .authService.signInWithOAuth("google");
    await vi.waitFor(() => expect(open).toHaveBeenCalledOnce());
    const url = new URL(open.mock.calls[0]![0] as string);
    const requestId = url.searchParams.get("requestId")!;
    expect(url.origin + url.pathname).toBe("https://hosted.example.org/auth");
    expect(url.searchParams.get("mode")).toBe("auth");
    expect(url.searchParams.get("startOAuth")).toBe("google");

    reply(popup, "other");
    reply(popup, requestId, "https://evil.example.com");
    reply(window, requestId);
    expect(auth.loginWithToken).not.toHaveBeenCalled();
    reply(popup, requestId);
    reply(popup, requestId);

    expect(await signingIn).toEqual({ isNewUser: true });
    expect(auth.loginWithToken).toHaveBeenCalledExactlyOnceWith({
      accessToken: "a",
    });
    expect(popup.close).toHaveBeenCalledOnce();
    expect(auth.requestOAuth).not.toHaveBeenCalled();
  });

  it("fails when the browser blocks the popup or the user closes it", async () => {
    vi.useFakeTimers();
    const popup = openPopup();
    const open = vi.spyOn(window, "open").mockReturnValueOnce(null);
    open.mockReturnValueOnce(popup as never);
    const { logic } = popupPage();
    const { authService } = logic.getAuthPageProps();

    await expect(authService.signInWithOAuth("google")).rejects.toThrow(
      "The browser blocked the sign-in window. Allow popups for Memex, then try again.",
    );
    const closed = expect(
      authService.signInWithOAuth("google"),
    ).rejects.toThrow("The sign-in did not finish. Please try again.");
    await vi.advanceTimersByTimeAsync(250);
    popup.closed = true;
    await vi.advanceTimersByTimeAsync(250);
    await closed;
    expect(vi.getTimerCount()).toBe(0);
  });

  it("closes the previous popup, and the last one with the page", async () => {
    const first = openPopup();
    const second = openPopup();
    const open = vi
      .spyOn(window, "open")
      .mockReturnValueOnce(first as never)
      .mockReturnValueOnce(second as never);
    const { logic } = popupPage();
    await logic.initialize();
    const { authService } = logic.getAuthPageProps();

    const firstSignIn = authService.signInWithOAuth("google");
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    const secondSignIn = authService.signInWithOAuth("google");
    const ended = Promise.allSettled([firstSignIn, secondSignIn]);
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(2));
    expect(first.close).toHaveBeenCalledOnce();
    expect(second.close).not.toHaveBeenCalled();

    await logic.cleanup();
    expect(second.close).toHaveBeenCalledOnce();
    second.closed = true;
    first.closed = true;
    expect((await ended).map((signIn) => signIn.status)).toEqual([
      "rejected",
      "rejected",
    ]);
  });

  const START_URL = "/?mode=auth&requestId=r1&startOAuth=google";
  const openAsPopup = (url = START_URL) => {
    vi.stubGlobal("opener", {});
    window.opener = {};
    window.history.replaceState(null, "", url);
  };
  afterEach(() => {
    window.opener = null;
  });

  it("starts the requested sign-in once in the popup page", async () => {
    openAsPopup();
    const { logic, auth } = createAuthPageLogic();

    await logic.initialize();
    await vi.waitFor(() => expect(auth.requestOAuth).toHaveBeenCalledOnce());

    expect(auth.requestOAuth).toHaveBeenCalledWith(
      "google",
      {
        redirectTo: "https://app.example.com/?mode=auth&requestId=r1",
        scopes: "openid email profile",
      },
      { timeoutMs: 0 },
    );
    expect(window.location.search).toBe("?mode=auth&requestId=r1");
  });

  it.each([
    ["a missing request", "/?mode=auth&startOAuth=google"],
    ["another mode", "/?mode=login&requestId=r1&startOAuth=google"],
    ["a provider that is not offered", START_URL.replace("google", "github")],
  ])("starts no sign-in for %s", async (_name, url) => {
    openAsPopup(url);
    const { logic, auth } = createAuthPageLogic();

    await logic.initialize();
    await settle();

    expect(auth.getCurrentAuthUser).not.toHaveBeenCalled();
  });

  it("leaves a signed-in user alone, but signs in an anonymous one", async () => {
    openAsPopup();
    const signedIn = createAuthPageLogic();
    signedIn.auth.getCurrentAuthUser.mockResolvedValue({ uid: "1" });
    await signedIn.logic.initialize();
    await settle();
    expect(signedIn.auth.requestOAuth).not.toHaveBeenCalled();

    openAsPopup();
    const anonymous = createAuthPageLogic();
    anonymous.auth.getCurrentAuthUser.mockResolvedValue({ isAnonymous: true });
    await anonymous.logic.initialize();
    await vi.waitFor(() =>
      expect(anonymous.auth.linkOAuthIdentity).toHaveBeenCalledOnce(),
    );
  });

  it("starts no sign-in when the popup page closes first", async () => {
    openAsPopup();
    const user = deferred<unknown>();
    const { logic, auth } = createAuthPageLogic();
    auth.getCurrentAuthUser.mockReturnValue(user.promise);
    await logic.initialize();

    await logic.cleanup();
    user.resolve(null);
    await settle();

    expect(auth.getCurrentAuthUser).toHaveBeenCalledOnce();
  });

  it("reports a failed start and reloads the page with the error", async () => {
    openAsPopup();
    const replace = stubLocationReplace();
    const { logic, auth, captureError } = createAuthPageLogic();
    auth.requestOAuth.mockRejectedValue(new Error("Denied"));

    await logic.initialize();
    await vi.waitFor(() => expect(replace).toHaveBeenCalledOnce());

    expect(replace).toHaveBeenCalledWith(
      "https://app.example.com/?mode=auth&requestId=r1&error_description=Denied",
    );
    expect(captureError).toHaveBeenCalledExactlyOnceWith({
      type: "captureError",
      error: new Error("Denied"),
      options: { context: "Start hosted popup sign-in", errorClass: "yellow" },
    });
  });
});
