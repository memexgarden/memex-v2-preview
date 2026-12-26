// @vitest-environment jsdom
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { captureLoginHashInFrame } from "@/features/auth/utils/capture-login-hash-in-frame";
import type { AuthPageLogicDependencies } from "./logic-types";
import { createAuthFormLogic, deferred } from "./test-auth-form-logic";

vi.mock("@/features/auth/utils/capture-login-hash-in-frame", () => ({
  captureLoginHashInFrame: vi.fn(),
}));

const NOW = new Date("2026-12-22T12:00:00Z");
const oldUser = { uid: "user-1", created_at: "2026-01-01T00:00:00Z" };
const newUser = { uid: "user-1", created_at: "2026-12-22T11:59:30Z" };

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  vi.spyOn(window, "close").mockImplementation(() => {});
  vi.mocked(captureLoginHashInFrame).mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

function createWithUser(
  getCurrentUser: AuthPageLogicDependencies["authService"]["getCurrentUser"],
  overrides: Partial<AuthPageLogicDependencies> = {},
) {
  const { authService } = createAuthFormLogic();
  return createAuthFormLogic({
    authService: { ...authService, getCurrentUser },
    ...overrides,
  });
}

describe("auth form start", () => {
  it.each([
    ["/?error_description=Access%2520denied&error=x", "Access denied"],
    ["/?error=x#error_description=y", "x"],
    ["/#error_description=From%20hash", "From hash"],
    ["/?error=Auth%20session%20missing!", null],
    ["/?error=100%25", "URI malformed"],
  ])("reads the error of the redirect %s", async (url, error) => {
    window.history.replaceState(null, "", url);
    const { logic } = createAuthFormLogic();

    await logic.initialize();

    expect(logic.state.error).toBe(error);
    expect(logic.state.initializeState).toBe("success");
  });

  it.each([
    ["signed-in", oldUser],
    ["anonymous", { ...oldUser, isAnonymous: true }],
  ])(
    "opens the recovery form, and keeps it for a user who is %s",
    async (_name, user) => {
      window.history.replaceState(null, "", "/?mode=recovery");
      const needsAdmin = vi.fn(async () => true);
      const form = createWithUser(async () => user as never, {
        instanceAdminSetup: { needsAdmin, createAdmin: async () => {} },
      });

      await form.logic.initialize();

      expect(form.logic.state).toMatchObject({
        mode: "recovery",
        isConvertingAnonymousUser: false,
        success: false,
        preflightStage: "ready",
      });
      expect(form.onSuccess).not.toHaveBeenCalled();
      expect(needsAdmin).not.toHaveBeenCalled();
    },
  );

  it("shows a failed admin check and stops", async () => {
    const getCurrentUser = vi.fn(async () => null);
    const { logic } = createWithUser(getCurrentUser, {
      instanceAdminSetup: {
        needsAdmin: async () => {
          throw new Error("Offline");
        },
        createAdmin: async () => {},
      },
    });

    await logic.initialize().catch(() => {});

    expect(logic.state).toMatchObject({
      error: "Offline",
      initializeError: "Offline",
      preflightStage: "ready",
    });
    expect(getCurrentUser).not.toHaveBeenCalled();
  });

  it.each([
    [oldUser, false],
    [newUser, true],
    [{ uid: "user-1" }, false],
  ])("completes an existing session (%j)", async (user, isNewUser) => {
    const form = createWithUser(async () => user as never);

    await form.logic.initialize();

    expect(form.onSuccess).toHaveBeenCalledExactlyOnceWith({ isNewUser });
    expect(form.history("preflightStage")).toEqual([
      "checking-auth",
      "completing-existing-session",
      "ready",
    ]);
  });

  it("locks the sign-up form for an anonymous user", async () => {
    const form = createWithUser(
      async () => ({ ...oldUser, isAnonymous: true }) as never,
    );

    await form.logic.initialize();
    form.logic.setMode("login");
    form.logic.toggleMode();

    expect(form.logic.state).toMatchObject({
      mode: "signup",
      isConvertingAnonymousUser: true,
    });
    expect(form.onSuccess).not.toHaveBeenCalled();
  });

  it("reads the user again after the extension sync", async () => {
    const synced = deferred();
    const getCurrentUser = vi
      .fn(async () => oldUser as never)
      .mockResolvedValueOnce(null as never);
    const form = createWithUser(getCurrentUser, {
      preflight: {
        hasInstalledExtension: true,
        waitForExtensionSyncIfInstalled: () => synced.promise,
      },
    });
    const starting = form.logic.initialize();
    await vi.waitFor(() =>
      expect(form.logic.state.preflightStage).toBe("syncing-extension"),
    );
    expect(getCurrentUser).toHaveBeenCalledOnce();

    synced.resolve();
    await starting;

    expect(getCurrentUser).toHaveBeenCalledTimes(2);
    expect(form.onSuccess).toHaveBeenCalledOnce();
    expect(form.history("preflightStage")).toEqual([
      "checking-auth",
      "syncing-extension",
      "completing-existing-session",
      "ready",
    ]);
  });

  it("does not read the user again when the page closes during the sync", async () => {
    const synced = deferred();
    const getCurrentUser = vi.fn(async () => null);
    const { logic } = createWithUser(getCurrentUser, {
      preflight: {
        hasInstalledExtension: true,
        waitForExtensionSyncIfInstalled: () => synced.promise,
      },
    });
    const starting = logic.initialize().catch(() => {});
    await vi.waitFor(() =>
      expect(logic.state.preflightStage).toBe("syncing-extension"),
    );

    const closing = logic.cleanup();
    synced.resolve();
    await Promise.all([starting, closing]);

    expect(getCurrentUser).toHaveBeenCalledOnce();
  });

  it("does not wait for an extension that is not installed", async () => {
    const waitForExtensionSyncIfInstalled = vi.fn(async () => {});
    const { logic } = createWithUser(async () => null, {
      preflight: { waitForExtensionSyncIfInstalled },
    });

    await logic.initialize();

    expect(waitForExtensionSyncIfInstalled).not.toHaveBeenCalled();
    expect(logic.state.preflightStage).toBe("ready");
  });

  it.each([
    [new Error("Auth session missing!"), null, "success"],
    [
      Object.assign(new Error("None"), { name: "AuthSessionMissingError" }),
      null,
      "success",
    ],
    [new Error("Offline"), "Offline", "error"],
  ])("handles a failed session read (%s)", async (error, text, state) => {
    const { logic } = createWithUser(async () => {
      throw error;
    });

    await logic.initialize().catch(() => {});

    expect(logic.state).toMatchObject({
      error: text,
      initializeState: state,
      preflightStage: "ready",
    });
  });

  it("discards initial and event reads when the session ends", async () => {
    const initial = deferred<null>();
    const next = deferred<null>();
    let report!: (signedIn: boolean) => void;
    const read = vi.fn(() => next.promise).mockReturnValueOnce(initial.promise);
    const { logic, onSuccess } = createWithUser(read, {
      preflight: {
        subscribeAuthState: (listener) => {
          report = listener;
          return vi.fn();
        },
      },
    });
    const starting = logic.initialize();
    await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
    report(true);
    await starting;
    expect(read).toHaveBeenCalledTimes(2);
    report(false);
    initial.reject(new Error("Old initial read"));
    next.reject(new Error("Old event read"));
    await Promise.allSettled([initial.promise, next.promise]);
    expect(logic.state.error).toBeNull();
    expect(logic.state.preflightStage).toBe("ready");
    expect(onSuccess).not.toHaveBeenCalled();
    await logic.cleanup();
  });

  it("follows the migration and the session until the page closes", async () => {
    let reportMigration!: (state: "migrating") => void;
    let reportSession!: (hasSession: boolean) => void;
    const stopMigration = vi.fn();
    const stopSession = vi.fn();
    const getCurrentUser = vi
      .fn(async () => newUser as never)
      .mockResolvedValueOnce(null as never);
    const form = createWithUser(getCurrentUser, {
      preflight: {
        subscribeMigrationState: (listener) => {
          reportMigration = listener;
          return stopMigration;
        },
        subscribeAuthState: (listener) => {
          reportSession = listener;
          return stopSession;
        },
      },
    });
    await form.logic.initialize();

    reportMigration("migrating");
    expect(form.logic.state.migrationState).toBe("migrating");
    reportSession(false);
    expect(getCurrentUser).toHaveBeenCalledOnce();
    reportSession(true);
    await vi.waitFor(() =>
      expect(form.onSuccess).toHaveBeenCalledExactlyOnceWith({
        isNewUser: true,
      }),
    );

    await form.logic.cleanup();
    expect(stopMigration).toHaveBeenCalledOnce();
    expect(stopSession).toHaveBeenCalledOnce();
  });

  it("shows the error of the host when it rejects a session at start", async () => {
    const { logic } = createWithUser(async () => oldUser as never, {
      onSuccess: () => {
        throw new Error("Host failed");
      },
    });

    await logic.initialize().catch(() => {});

    expect(logic.state).toMatchObject({
      error: "Host failed",
      initializeState: "error",
      preflightStage: "ready",
      success: false,
    });
  });

  it("shows the error of the host when it rejects a later session, and takes the next one", async () => {
    let report!: (hasSession: boolean) => void;
    const getCurrentUser = vi
      .fn(async () => oldUser as never)
      .mockResolvedValueOnce(null as never);
    const onSuccess = vi.fn().mockImplementationOnce(() => {
      throw new Error("Host failed");
    });
    const { logic, logger } = createWithUser(getCurrentUser, {
      onSuccess,
      preflight: {
        subscribeAuthState: (listener) => {
          report = listener;
          return vi.fn();
        },
      },
    });
    await logic.initialize();

    report(true);

    await vi.waitFor(() => expect(logic.state.error).toBe("Host failed"));
    expect(logger.error).toHaveBeenCalledOnce();
    expect(logic.state.success).toBe(false);

    report(true);

    await vi.waitFor(() =>
      expect(logic.state).toMatchObject({ success: true, error: null }),
    );
    expect(onSuccess).toHaveBeenCalledTimes(2);
    await logic.cleanup();
  });

  it("clears every pairing card when a redirect cannot resume", async () => {
    window.history.replaceState(null, "", "/#claude_login=bad");
    const { logic } = createAuthFormLogic({
      claudeLogin: {
        resume: () => {
          throw new Error("Bad login state");
        },
      } as never,
    });
    expect(logic.state.claudePairing).not.toBeNull();

    await logic.initialize().catch(() => {});

    expect(logic.state).toMatchObject({
      claudePairing: null,
      error: "Bad login state",
      initializeState: "error",
    });
  });
});

describe.each([
  ["chatgpt", "chatgptLogin", "chatgptPairing"],
  ["claude", "claudeLogin", "claudePairing"],
  ["grok", "grokLogin", "grokPairing"],
] as const)("%s sign-in from the form", (provider, input, pairing) => {
  function createInFrame() {
    const captured = deferred<string>();
    let frameSignal: AbortSignal | undefined;
    vi.mocked(captureLoginHashInFrame).mockImplementation(({ signal }) => {
      frameSignal = signal;
      return Effect.tryPromise({
        try: () => captured.promise,
        catch: (error) => error as Error,
      });
    });
    const service = {
      resume: vi.fn((hash?: string) => Boolean(hash)),
      start: vi.fn(() =>
        Effect.succeed({ status: "failed", error: "Stopped" }),
      ),
      cancel: vi.fn(() => Effect.void),
    };
    const { authService } = createAuthFormLogic();
    const form = createAuthFormLogic({
      authService: {
        ...authService,
        getSubscriptionLoginUrl: vi.fn(async () => "https://login.example.com"),
      },
      [input]: service,
    });
    return { ...form, service, captured, signal: () => frameSignal! };
  }

  it("shows the pending card while the frame signs in, then resumes", async () => {
    const { logic, service, captured, authService } = createInFrame();
    const signingIn = logic.signInWithOAuth(provider);
    await vi.waitFor(() =>
      expect(logic.state[pairing]).toEqual({ status: "pending" }),
    );
    expect(logic.state).toMatchObject({
      isLoading: true,
      pendingOAuthProvider: provider,
    });
    expect(captureLoginHashInFrame).toHaveBeenCalledExactlyOnceWith({
      url: "https://login.example.com",
      hashKey: `${provider}_login`,
      signal: expect.any(AbortSignal),
    });

    captured.resolve("#hash");
    await signingIn;
    await vi.waitFor(() => expect(logic.state.error).toBe("Stopped"));

    expect(service.resume).toHaveBeenCalledExactlyOnceWith("#hash");
    expect(service.start).toHaveBeenCalledOnce();
    expect(authService.signInWithOAuth).not.toHaveBeenCalled();
    expect(logic.state.pendingOAuthProvider).toBe(provider);
  });

  it("closes the card when the frame fails", async () => {
    const { logic, service, captured } = createInFrame();
    const signingIn = logic.signInWithOAuth(provider);
    captured.reject(new Error("Took too long"));
    await signingIn;

    expect(logic.state).toMatchObject({
      [pairing]: null,
      isLoading: false,
      pendingOAuthProvider: null,
      error: "Took too long",
      oauthError: "Took too long",
    });
    expect(service.start).not.toHaveBeenCalled();
  });

  it.each(["cancel", "close"] as const)(
    "stops the frame on %s",
    async (how) => {
      const { logic, service, captured, signal } = createInFrame();
      const signingIn = logic.signInWithOAuth(provider);
      await vi.waitFor(() => expect(signal()).toBeDefined());

      if (how === "close") await logic.cleanup();
      else if (provider === "chatgpt") await logic.cancelChatgptLogin();
      else if (provider === "claude") await logic.cancelClaudeLogin();
      else await logic.cancelGrokLogin();
      expect(signal().aborted).toBe(true);
      captured.resolve("#hash");
      await signingIn;

      expect(service.resume).not.toHaveBeenCalled();
      expect(service.start).not.toHaveBeenCalled();
    },
  );

  it("starts no redirect when the page closes before the login address arrives", async () => {
    const address = deferred<string | null>();
    const { authService } = createAuthFormLogic();
    const { logic } = createAuthFormLogic({
      authService: {
        ...authService,
        getSubscriptionLoginUrl: () => address.promise,
      },
      [input]: { cancel: vi.fn() },
    });
    const signingIn = logic.signInWithOAuth(provider);

    await logic.cleanup();
    address.resolve(null);
    await signingIn;

    expect(authService.signInWithOAuth).not.toHaveBeenCalled();
  });

  it("signs in through the redirect without a login service", async () => {
    const { logic, authService } = createAuthFormLogic();

    await logic.signInWithOAuth(provider);

    expect(authService.signInWithOAuth).toHaveBeenCalledExactlyOnceWith(
      provider,
    );
    expect(captureLoginHashInFrame).not.toHaveBeenCalled();
  });
});
