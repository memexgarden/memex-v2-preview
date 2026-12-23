import { afterEach, describe, expect, it, vi } from "vitest";
import { LOCAL_LANDING_DEMO_OWNER_USER_ID } from "@app/common/features/demo-mode/types";
import type { AuthBackgroundLogic } from "./auth-background-logic";
import {
  authUser,
  createAuthBackground,
  newAuthUser,
  session,
  settle,
  userDoc,
} from "../utils/test-auth-background";

const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const initializes = (input: Record<string, unknown>, accessToken?: string) =>
  `function.initialize-user ${JSON.stringify({ ...input, clientTimeZone: timeZone })} ${JSON.stringify({ accessToken })}`;
const saved = (id: string) => [`cache.set ${id}`, `event ${id} true`];

afterEach(() => {
  vi.useRealTimers();
});

describe("AuthBackgroundLogic email sign-in", () => {
  it.each(["login", "signup"] as const)(
    "signs in with email and password (%s)",
    async (method) => {
      const t = createAuthBackground({ users: [userDoc("a")] });
      await t.logic.initialize();
      t.takeTrace();
      t.server.signInAs = authUser("a", { accessToken: "fresh" });
      await expect(
        t.logic.authWithEmailAndPassword("a@example.com", "pw", method),
      ).resolves.toEqual({ ...userDoc("a"), isNewUser: method === "signup" });
      expect(t.trace).toEqual([
        `auth.authWithEmailAndPassword a@example.com ${method}`,
        initializes({ userId: "a" }, "fresh"),
        "user.get a",
        ...saved("a"),
      ]);
      expect((await t.logic.getCurrentAuthUser())?.uid).toBe("a");
      expect((await t.logic.getCachedCurrentUser())?.id).toBe("a");
    },
  );

  it("fails when the profile is not there", async () => {
    const t = createAuthBackground();
    t.server.signInAs = authUser("a");
    await expect(
      t.logic.authWithEmailAndPassword("a@example.com", "pw", "login"),
    ).rejects.toThrow("Failed to get user");
    expect(t.cachedUser()).toBeNull();
    expect(t.events).toEqual([]);
  });

  it("returns the second factor challenge without a sign-in", async () => {
    const t = createAuthBackground({ users: [userDoc("a")] });
    t.server.challenge = "challenge-1";
    await expect(
      t.logic.signInWithPasswordOrChallenge("a@example.com", "pw"),
    ).resolves.toEqual({ challenge: "challenge-1" });
    expect(t.trace).toEqual([]);

    t.server.challenge = null;
    t.server.signInAs = authUser("a");
    await expect(
      t.logic.signInWithPasswordOrChallenge("a@example.com", "pw"),
    ).resolves.toEqual({ user: { ...userDoc("a"), isNewUser: false } });
    expect(t.trace.slice(-2)).toEqual(saved("a"));
  });

  it("finishes a second factor for a password and for a provider", async () => {
    const verification = { challenge: "c", code: "1", method: "totp" } as const;
    const t = createAuthBackground({ users: [userDoc("a")] });
    t.server.signInAs = newAuthUser("a");
    await expect(t.logic.signInWithSecondFactor(verification)).resolves.toEqual(
      { ...userDoc("a"), isNewUser: true },
    );
    expect(t.takeTrace()).toEqual([
      "auth.signInWithSecondFactor 1",
      initializes({ userId: "a" }),
      "user.get a",
      ...saved("a"),
    ]);

    const provider = createAuthBackground({ users: [userDoc("a")] });
    provider.server.signInAs = newAuthUser("a");
    provider.server.completedProviderId = "google";
    await expect(
      provider.logic.signInWithSecondFactor(verification),
    ).resolves.toMatchObject({ id: "a", isNewUser: true });
    expect(provider.trace).toEqual([
      "auth.signInWithSecondFactor 1",
      initializes({ userId: "a" }, "access"),
      "user.profile a",
      ...saved("a"),
    ]);
  });

  it.each([
    [
      "Email sign-in",
      "auth.signInWithPassword",
      (logic) => logic.signInWithPasswordOrChallenge("a", "b"),
    ],
    [
      "Two-factor sign-in",
      "auth.signInWithSecondFactor",
      (logic) =>
        logic.signInWithSecondFactor({
          challenge: "c",
          code: "1",
          method: "totp",
        }),
    ],
    [
      "Read two-factor settings",
      "auth.getTwoFactorStatus",
      (logic) => logic.getTwoFactorStatus(),
    ],
    [
      "Enable two-factor authentication",
      "auth.enableTwoFactor",
      (logic) => logic.enableTwoFactor("pw"),
    ],
    [
      "Verify two-factor enrollment",
      "auth.verifyTwoFactorEnrollment",
      (logic) => logic.verifyTwoFactorEnrollment("1"),
    ],
    [
      "Disable two-factor authentication",
      "auth.disableTwoFactor",
      (logic) => logic.disableTwoFactor("pw"),
    ],
    [
      "Reset account password",
      "auth.resetPasswordWithToken",
      (logic) => logic.resetPasswordWithToken("t", "pw"),
    ],
  ] as [string, string, (logic: AuthBackgroundLogic) => Promise<unknown>][])(
    "reports a failure of: %s",
    async (context, name, run) => {
      const t = createAuthBackground();
      t.failures.set(name, new Error("refused"));
      await expect(run(t.logic)).rejects.toThrow("refused");
      expect(t.trace.at(-1)).toBe(`capture refused | ${context}`);
    },
  );
});

describe("AuthBackgroundLogic anonymous accounts", () => {
  it("signs in anonymously and keeps the session without a profile", async () => {
    vi.useFakeTimers();
    const t = createAuthBackground();
    t.server.signInAs = authUser("anon", { isAnonymous: true });
    const user = t.logic.ensureAnonymousUser();
    await vi.advanceTimersByTimeAsync(7 * 250);
    await expect(user).resolves.toBeNull();
    expect(t.trace.slice(0, 3)).toEqual([
      "auth.signInAnonymously",
      "auth.refreshIdToken",
      initializes({ userId: "anon" }, "access"),
    ]);
    expect(t.takeTrace().slice(-2)).toEqual([
      "cache.remove",
      "event null true",
    ]);
    // The session counts as loaded, so this does not read the profile again.
    await expect(t.logic.hydrateCurrentUserProfile()).resolves.toBeNull();
    expect(t.trace).toEqual([]);
  });

  it("reuses the session, and initializes an anonymous one again", async () => {
    const t = createAuthBackground({
      signedInAs: authUser("anon", { isAnonymous: true }),
      users: [userDoc("anon")],
    });
    expect((await t.logic.ensureAnonymousUser())?.id).toBe("anon");
    expect(t.trace).toEqual([
      "user.profile anon",
      ...saved("anon"),
      "auth.refreshIdToken",
      initializes({ userId: "anon" }, "access"),
    ]);

    const full = createAuthBackground({
      signedInAs: authUser("a"),
      users: [userDoc("a")],
    });
    await full.logic.ensureAnonymousUser();
    expect(full.trace).toEqual(["user.profile a", ...saved("a")]);
  });

  it("initializes a session that has no profile yet", async () => {
    vi.useFakeTimers();
    const t = createAuthBackground({
      signedInAs: authUser("anon", { isAnonymous: true }),
      users: [userDoc("anon")],
    });
    // One read, and eight more that wait for the profile.
    t.server.missingProfileReads = 18;
    const user = t.logic.ensureAnonymousUser();
    await vi.advanceTimersByTimeAsync(7 * 250);
    expect((await user)?.id).toBe("anon");
    expect(t.trace.slice(-7)).toEqual([
      "cache.remove",
      "event null true",
      "auth.refreshIdToken",
      initializes({ userId: "anon" }, "access"),
      "user.profile anon",
      ...saved("anon"),
    ]);
  });

  it("opens a shared invite and loads the profile afterwards", async () => {
    const t = createAuthBackground({ users: [userDoc("anon")] });
    t.server.signInAs = authUser("anon", { isAnonymous: true });
    const sharedInvite = { resourceId: "r" };
    t.server.functionResults["initialize-user"] = { ok: true, sharedInvite };
    await expect(
      t.logic.ensureAnonymousUserForSharedInvite({ key: " key " }),
    ).resolves.toEqual({ user: null, sharedInvite });
    await settle();
    expect(t.trace).toEqual([
      "auth.signInAnonymously",
      "auth.refreshIdToken",
      initializes({ userId: "anon", sharedInviteKey: "key" }, "access"),
      "event null true",
      "user.profile anon",
      ...saved("anon"),
    ]);
    await expect(
      t.logic.ensureAnonymousUserForSharedInvite({ key: " " }),
    ).rejects.toThrow("Shared invite key is required");
    t.server.functionResults = {};
    await expect(
      t.logic.ensureAnonymousUserForSharedInvite({ key: "old" }),
    ).rejects.toThrow("Shared invite could not be opened");
  });

  it("logs a profile that does not load after the invite opened", async () => {
    const t = createAuthBackground({
      signedInAs: authUser("anon", { isAnonymous: true }),
      users: [userDoc("anon")],
    });
    t.server.functionResults["initialize-user"] = {
      ok: true,
      sharedInvite: {},
    };
    t.failures.set("cache.set", new Error("full"));
    await t.logic.ensureAnonymousUserForSharedInvite({ key: "key" });
    await settle();
    expect(t.trace.at(-1)).toBe(
      "log.error Failed to hydrate anonymous shared invite user",
    );
  });

  it("converts an anonymous account and keeps its id", async () => {
    const anonymous = authUser("anon", { isAnonymous: true });
    const t = createAuthBackground({
      signedInAs: anonymous,
      users: [userDoc("anon")],
    });
    await t.logic.initialize();
    await t.logic.updateAnonymousEmail("new@example.com");
    expect(t.takeTrace()).toEqual(["auth.updateEmail new@example.com"]);
    await expect(
      t.logic.convertAnonymousUserWithEmailAndPassword("new@example.com", "pw"),
    ).resolves.toMatchObject({
      id: "anon",
      email: "new@example.com",
      isNewUser: false,
    });
    expect(t.trace).toEqual([
      "auth.convertAnonymousUser new@example.com",
      "auth.refreshIdToken",
      initializes({ userId: "anon" }, "access"),
      "user.update anon email",
      "user.profile anon",
      ...saved("anon"),
    ]);
    expect(await t.logic.getCurrentAuthUser()).toMatchObject({
      email: "new@example.com",
      isAnonymous: false,
    });
  });

  it("refuses to convert a full account or to change the id", async () => {
    const t = createAuthBackground({ signedInAs: authUser("a") });
    const convert = () =>
      t.logic.convertAnonymousUserWithEmailAndPassword("n@example.com", "pw");
    await expect(convert()).rejects.toThrow("Current user is not anonymous");
    await expect(t.logic.updateAnonymousEmail("n@example.com")).rejects.toThrow(
      "Current user is not anonymous",
    );
    t.server.authUser = authUser("anon", { isAnonymous: true });
    t.server.signInAs = authUser("other");
    await expect(convert()).rejects.toThrow(
      "Anonymous conversion changed user id",
    );
    expect(t.trace).toEqual(["auth.convertAnonymousUser n@example.com"]);
  });
});

describe("AuthBackgroundLogic landing demo", () => {
  const demoId = LOCAL_LANDING_DEMO_OWNER_USER_ID;

  it("signs in to the demo when there is no full account", async () => {
    const t = createAuthBackground({ users: [userDoc(demoId)] });
    t.server.signInAs = authUser(demoId);
    t.server.functionResults["create-landing-demo-session"] = {
      session: session({ accessToken: "demo" }),
    };
    expect((await t.logic.ensureLandingDemoUser()).id).toBe(demoId);
    expect(t.trace).toEqual([
      expect.stringContaining("function.create-landing-demo-session"),
      "auth.loginWithCustomToken demo",
      `user.profile ${demoId}`,
      ...saved(demoId),
    ]);

    // The demo session that is there needs no new sign-in.
    t.takeTrace();
    await t.logic.ensureLandingDemoUser();
    expect(t.trace).toEqual([`user.profile ${demoId}`, ...saved(demoId)]);
  });

  it("keeps a full account, and fails without its profile", async () => {
    const t = createAuthBackground({
      signedInAs: authUser("a"),
      users: [userDoc("a")],
    });
    expect((await t.logic.ensureLandingDemoUser()).id).toBe("a");
    expect(t.trace).toEqual(["user.profile a", ...saved("a")]);

    vi.useFakeTimers();
    const missing = createAuthBackground({ signedInAs: authUser("a") });
    const check = expect(missing.logic.ensureLandingDemoUser()).rejects.toThrow(
      "Current user profile is unavailable",
    );
    await vi.advanceTimersByTimeAsync(7 * 250);
    await check;
  });

  it("starts the onboarding of a converted demo account", async () => {
    const t = createAuthBackground({
      signedInAs: authUser("a"),
      users: [userDoc("a")],
    });
    const start = (expectedUserId: string) =>
      t.logic.startLandingDemoConversionOnboarding({ expectedUserId });
    const user = await start(" a ");
    expect(user.onboardingPath).toMatchObject({ status: "in_progress" });
    expect(t.users.get("a")?.onboardingPath).toEqual(user.onboardingPath);
    expect(t.trace).toEqual([
      "user.get a",
      "user.update a onboardingPath",
      ...saved("a"),
    ]);
    await expect(start("b")).rejects.toThrow(
      "Landing demo conversion user does not match",
    );
    t.server.authUser = authUser("a", { isAnonymous: true });
    await expect(start("a")).rejects.toThrow(
      "Landing demo user must sign up before onboarding",
    );
    t.server.authUser = authUser("missing");
    await expect(start("missing")).rejects.toThrow(
      "Landing demo conversion profile is unavailable",
    );
  });
});

describe("AuthBackgroundLogic provider sign-in", () => {
  it("logs in with a session and syncs the linked X profile", async () => {
    const t = createAuthBackground();
    t.server.signInAs = newAuthUser("a");
    t.server.session = session({ accessToken: "fresh" });
    const login = session({ accessToken: "old", providerToken: " x-token " });
    await expect(t.logic.loginWithToken(login)).resolves.toEqual({
      isNewUser: true,
      session: t.server.session,
    });
    const sync =
      'function.sync-x-profile {"providerToken":"x-token"} {"accessToken":"fresh"}';
    expect(t.takeTrace()).toEqual([
      "auth.loginWithCustomToken old",
      "auth.refreshIdToken",
      initializes({ userId: "a" }, "fresh"),
      sync,
    ]);

    t.failures.set("function.sync-x-profile", new Error("offline"));
    await t.logic.loginWithToken(login, { skipUserInitialization: true });
    expect(t.trace).toEqual([
      "auth.loginWithCustomToken old",
      "auth.refreshIdToken",
      sync,
      "log.error Failed to sync linked X profile",
    ]);

    t.failures.set("auth.loginWithCustomToken", new Error("refused"));
    await expect(t.logic.loginWithToken(login)).rejects.toThrow("refused");
    expect(t.trace.at(-1)).toBe("log.error Failed to log in with token");
  });

  it.each(["google", "chatgpt", "claude", "grok"])(
    "completes a callback of %s",
    async (providerId) => {
      const t = createAuthBackground({ users: [userDoc("a")] });
      t.server.signInAs = authUser("a");
      t.server.completedProviderId = providerId;
      t.server.session = session({ providerToken: "p" });
      await expect(
        t.logic.completeOAuthFromCallbackUrl("https://callback"),
      ).resolves.toEqual({ isNewUser: false });
      expect(t.trace).toEqual([
        "auth.completeOAuthFromCallbackUrl https://callback",
        initializes({ userId: "a", providerId, providerToken: "p" }, "access"),
        ...(providerId === "google" ? [] : ["aiRuntime.listConnections"]),
        "user.profile a",
        ...saved("a"),
      ]);
    },
  );

  it("completes an X callback and claims the bot account", async () => {
    const t = createAuthBackground({ users: [userDoc("a")] });
    t.server.signInAs = authUser("a");
    t.server.completedProviderId = "twitter";
    t.server.session = session({ providerToken: "p" });
    await t.logic.completeOAuthFromCallbackUrl("https://callback");
    expect(t.trace).toEqual([
      "auth.completeOAuthFromCallbackUrl https://callback",
      initializes(
        { userId: "a", providerId: "twitter", providerToken: "p" },
        "access",
      ),
      'function.sync-x-profile {"providerToken":"p"} {"accessToken":"access"}',
      "function.claim-twitter-bot-account {}",
      "user.profile a",
      ...saved("a"),
      "user.version a",
      "user.entitlement a",
    ]);
  });

  it("fails a callback whose profile does not load", async () => {
    vi.useFakeTimers();
    const t = createAuthBackground();
    t.server.signInAs = authUser("a");
    t.server.completedProviderId = "google";
    const check = expect(
      t.logic.completeOAuthFromCallbackUrl("https://callback"),
    ).rejects.toThrow(
      "Authenticated session created, but user profile could not be loaded",
    );
    await vi.advanceTimersByTimeAsync(7 * 250);
    await check;
  });

  it("claims the bot account without a session or a profile", async () => {
    const t = createAuthBackground();
    t.server.functionResults["claim-twitter-bot-account"] = { claimed: true };
    await expect(t.logic.claimTwitterBotAccount({})).resolves.toEqual({
      claimed: true,
    });
    t.server.authUser = authUser("a");
    await t.logic.claimTwitterBotAccount({});
    const claim = "function.claim-twitter-bot-account {}";
    const read = ["user.profile a", "user.get a"];
    expect(t.trace).toEqual([claim, claim, ...read, ...read]);
  });
});

describe("AuthBackgroundLogic user initialization", () => {
  it("shares a running initialization unless an invite still needs one", async () => {
    const t = createAuthBackground({ users: [userDoc("a")] });
    t.server.signInAs = authUser("a");
    const release = t.hold("function.initialize-user");
    const logins = [
      t.logic.loginWithToken(session()),
      t.logic.loginWithToken(session()),
    ];
    await settle();
    release();
    await Promise.all(logins);
    const runs = () =>
      t
        .takeTrace()
        .filter((entry) => entry.startsWith("function.initialize-user"));
    expect(runs()).toHaveLength(1);

    const releaseAgain = t.hold("function.initialize-user");
    const login = t.logic.loginWithToken(session());
    await settle();
    const invite = t.logic
      .ensureAnonymousUserForSharedInvite({ key: "key" })
      .catch((error: Error) => error.message);
    await settle();
    releaseAgain();
    await login;
    await expect(invite).resolves.toBe("Shared invite could not be opened");
    expect(runs()).toHaveLength(2);
  });

  it("sends only the values that it has", async () => {
    const t = createAuthBackground({ signedInAs: authUser("a") });
    await expect(
      t.logic.initializeUserFn({ providerId: "google", clientTimeZone: "UTC" }),
    ).resolves.toEqual({ ok: true });
    t.server.authUser = null;
    await t.logic.initializeUserFn();
    expect(t.trace).toEqual([
      'function.initialize-user {"userId":"a","clientTimeZone":"UTC"} {}',
      initializes({}),
    ]);
  });
});
