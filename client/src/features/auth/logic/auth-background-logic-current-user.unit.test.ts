import { LOCAL_LANDING_DEMO_OWNER_USER_ID } from "@app/common/features/demo-mode/types";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { UserDoc } from "@app/common/features/users/types";
import {
  authUser,
  createAuthBackground,
  newAuthUser,
  session,
  settle,
  userDoc,
} from "../utils/test-auth-background";

const freshRead = (id: string) => [
  `user.profile ${id}`,
  `cache.set ${id}`,
  `event ${id} true`,
];

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("AuthBackgroundLogic start", () => {
  it("clears the stored profile and reports signed out without a session", async () => {
    const t = createAuthBackground({ cachedUser: userDoc("a") });
    await t.logic.initialize();
    expect(t.trace).toEqual(["cache.remove", "event null false"]);
    expect(t.logic.state).toEqual({
      pendingOAuthTabId: null,
      pendingOAuthProvider: null,
      syncState: "success",
      migrationState: "idle",
    });
    await expect(t.logic.getCurrentAuthUser()).resolves.toBeNull();
    expect(t.cachedUser()).toBeNull();
  });

  it("keeps the stored profile when the session is there", async () => {
    const t = createAuthBackground({
      signedInAs: authUser("a"),
      cachedUser: userDoc("a"),
    });
    await t.logic.initialize();
    expect(t.trace).toEqual([]);
    t.server.authUser = null;
    // The start result answers later reads.
    expect((await t.logic.getCurrentAuthUser())?.uid).toBe("a");
    expect((await t.logic.readCachedCurrentUserForBoot())?.id).toBe("a");
  });

  it("logs a failed session read and keeps the stored profile", async () => {
    const t = createAuthBackground({ cachedUser: userDoc("a") });
    t.failures.set("auth.getCurrentUser", new Error("offline"));
    await t.logic.initialize();
    expect(t.trace).toEqual([
      "log.error Failed to read current auth user during auth bootstrap",
    ]);
    expect(t.cachedUser()?.id).toBe("a");
    await expect(t.logic.getCurrentAuthUser()).resolves.toBeNull();
  });

  it("clears a profile from before the start that belongs to another account", async () => {
    const t = createAuthBackground({
      signedInAs: authUser("a"),
      users: [userDoc("a")],
    });
    await t.logic.getCurrentUser();
    t.server.authUser = authUser("b");
    t.takeTrace();
    await t.logic.initialize();
    expect(t.trace).toEqual(["cache.remove"]);
    await expect(t.logic.getCachedCurrentUser()).resolves.toBeNull();
  });
});

describe("AuthBackgroundLogic auth changes", () => {
  it("loads the new account, and clears the profile after a sign-out", async () => {
    const t = createAuthBackground({
      signedInAs: authUser("a"),
      users: [userDoc("a"), userDoc("b")],
    });
    await t.logic.initialize();
    await t.logic.getCurrentUser();
    t.takeTrace();

    t.authListeners.send(authUser("a"));
    await settle();
    expect(t.takeTrace()).toEqual([]);

    t.server.authUser = authUser("b");
    t.authListeners.send(authUser("b"));
    await settle();
    expect(t.takeTrace()).toEqual(["cache.remove", ...freshRead("b")]);

    t.server.authUser = null;
    t.authListeners.send(null);
    await settle();
    expect(t.takeTrace()).toEqual(["cache.remove"]);
    await expect(t.logic.getCachedCurrentUser()).resolves.toBeNull();
  });

  it("reports a failed load with the session that is still there", async () => {
    const t = createAuthBackground({ users: [userDoc("a")] });
    await t.logic.initialize();
    t.takeTrace();
    t.failures.set("user.profile", new Error("offline"));
    t.failures.set("cache.set", new Error("full"));
    t.authListeners.send(authUser("a"));
    await settle();
    expect(t.trace).toEqual([
      "cache.remove",
      "user.profile a",
      "log.error Failed to hydrate user after auth change",
      "event null true",
    ]);
  });

  it("reads the session again after cleanup and discards the old profile", async () => {
    const t = createAuthBackground();
    await t.logic.initialize();
    const release = t.hold("user.profile");
    const account = authUser(LOCAL_LANDING_DEMO_OWNER_USER_ID);
    t.users.set(account.uid, userDoc(account.uid));
    t.authListeners.send(account);
    await settle();
    await t.logic.cleanup();
    expect(t.authListeners.handlers.size).toBe(0);
    await t.logic.initialize();
    expect(t.authListeners.handlers.size).toBe(1);
    release();
    await settle();
    expect(t.cachedUser()).toBeNull();
    await expect(t.logic.getCurrentAuthUser()).resolves.toBeNull();
    t.authListeners.send(account);
    await settle();
    expect(t.cachedUser()?.id).toBe(account.uid);
    await t.logic.cleanup();
  });

  it("stops listening at cleanup", async () => {
    const t = createAuthBackground({ signedInAs: authUser("a") });
    await t.logic.initialize();
    expect(t.authListeners.handlers.size).toBe(1);
    expect(t.runtimeMessages.handlers.size).toBe(1);
    await t.logic.cleanup();
    expect(t.authListeners.handlers.size).toBe(0);
    expect(t.runtimeMessages.handlers.size).toBe(0);
  });
});

describe("AuthBackgroundLogic.getCurrentUser", () => {
  it("clears the profile without a session, and opens sign-in only on request", async () => {
    const t = createAuthBackground({ cachedUser: userDoc("a") });
    await expect(t.logic.getCurrentUser()).resolves.toBeNull();
    expect(t.takeTrace()).toEqual(["cache.remove"]);
    await expect(t.logic.getCurrentUser(true)).resolves.toBeNull();
    await expect(t.logic.refreshCurrentUser(true)).resolves.toBeNull();
    await expect(t.logic.refreshCurrentUser()).resolves.toBeNull();
    const openSignIn = [
      "cache.remove",
      "tabs.create http://127.0.0.1:54321/auth",
    ];
    expect(t.trace).toEqual([...openSignIn, ...openSignIn, "cache.remove"]);
  });

  it("reads the profile one time for calls at the same moment", async () => {
    const t = createAuthBackground({
      signedInAs: authUser("a"),
      users: [userDoc("a", { bio: "about" })],
    });
    const release = t.hold("user.profile");
    const calls = [
      t.logic.getCurrentUser(),
      t.logic.getCurrentUser(),
      t.logic.hydrateCurrentUserProfile(),
    ];
    await settle();
    const cached = t.logic.getCachedCurrentUser();
    release();
    for (const user of await Promise.all([...calls, cached])) {
      expect(user).toMatchObject({ id: "a", bio: "about" });
    }
    expect(t.trace).toEqual(freshRead("a"));
  });

  it("answers from memory and applies a newer profile in the background", async () => {
    const t = createAuthBackground({
      signedInAs: authUser("a"),
      users: [userDoc("a")],
    });
    await t.logic.getCurrentUser();
    t.takeTrace();
    await t.logic.getCurrentUser(false, { refreshIfStale: false });
    await settle();
    expect(t.takeTrace()).toEqual([]);

    await t.logic.getCurrentUser();
    await settle();
    const check = ["user.version a", "user.entitlement a"];
    expect(t.takeTrace()).toEqual(check);

    t.users.set("a", userDoc("a", { name: "New", updated_at: 11 }));
    const [first] = await Promise.all([
      t.logic.getCurrentUser(),
      t.logic.getCurrentUser(),
    ]);
    expect(first?.name).toBe("a");
    await settle();
    expect(t.takeTrace()).toEqual([...check, ...freshRead("a")]);
    expect((await t.logic.getCachedCurrentUser())?.name).toBe("New");

    // The next check is not blocked by the one that ended.
    await t.logic.getCurrentUser();
    await settle();
    expect(t.takeTrace()).toEqual(check);
  });

  it("logs a failed background check and drops the result for another account", async () => {
    const t = createAuthBackground({
      signedInAs: authUser("a"),
      users: [userDoc("a"), userDoc("b")],
    });
    await t.logic.getCurrentUser();
    t.failures.set("user.version", new Error("offline"));
    t.failures.set("user.profile", new Error("offline"));
    t.takeTrace();
    await t.logic.getCurrentUser();
    await settle();
    expect(t.takeTrace()).toEqual([
      "user.version a",
      "log.warn Failed to check cached user profile freshness; refreshing profile",
      "user.profile a",
      "log.warn Failed to revalidate cached current user profile",
    ]);

    t.failures.clear();
    t.failures.set("user.entitlement", new Error("offline"));
    const release = t.hold("user.profile");
    await t.logic.getCurrentUser();
    await settle();
    t.server.authUser = authUser("b");
    release();
    await settle();
    expect(t.takeTrace()).toEqual([
      "user.version a",
      "user.entitlement a",
      "log.warn Failed to check cached user entitlement freshness; refreshing profile",
      "user.profile a",
    ]);
  });

  it("uses the stored profile of the same account only", async () => {
    const signedInAs = authUser("a");
    const stored = userDoc("a", { name: "Stored" });
    const same = createAuthBackground({ signedInAs, cachedUser: stored });
    expect((await same.logic.getCurrentUser())?.name).toBe("Stored");

    for (const cachedUser of [userDoc("b"), { id: "a" }, null]) {
      const t = createAuthBackground({
        signedInAs,
        cachedUser,
        users: [userDoc("a")],
      });
      expect((await t.logic.getCurrentUser())?.name).toBe("a");
      expect(t.trace).toEqual(freshRead("a"));
    }
  });

  it("fills in the account's own data around the stored profile", async () => {
    const t = createAuthBackground({
      signedInAs: authUser("a", { displayName: "Account", photoURL: "p.png" }),
      users: [userDoc("a", { name: null, memexHandle: "handle" })],
    });
    await expect(t.logic.getCurrentUser()).resolves.toEqual(
      userDoc("a", {
        name: null,
        memexHandle: "handle",
        picture: "p.png",
        created_at: new Date("2020-01-01T00:00:00.000Z").getTime(),
      }),
    );
  });

  it("stops waiting for a profile after 15 seconds", async () => {
    vi.useFakeTimers();
    const t = createAuthBackground({ signedInAs: authUser("a") });
    t.hold("user.profile");
    const calls = [
      [t.logic.getCurrentUser(), "Auth current user hydration"],
      [
        t.logic.hydrateCurrentUserProfile(),
        "Auth current user profile hydration",
      ],
    ] as const;
    await settle();
    const all = [
      ...calls,
      [
        t.logic.getCachedCurrentUser(),
        "Auth cached current user hydration",
      ] as const,
    ];
    const checks = all.map(([promise, name]) =>
      expect(promise).rejects.toThrow(`${name} timed out after 15000ms`),
    );
    await vi.advanceTimersByTimeAsync(15_000);
    await Promise.all(checks);
  });
});

describe("AuthBackgroundLogic hydration of a new account", () => {
  it("waits for the profile and then opens the start page", async () => {
    vi.useFakeTimers();
    const t = createAuthBackground({
      signedInAs: newAuthUser("a"),
      users: [userDoc("a")],
    });
    t.server.missingProfileReads = 4;
    const user = t.logic.getCurrentUser();
    await vi.advanceTimersByTimeAsync(249);
    const missed = ["user.profile a", "user.get a"];
    expect(t.takeTrace()).toEqual([...missed, ...missed]);
    await vi.advanceTimersByTimeAsync(1);
    expect((await user)?.id).toBe("a");
    // Without a calling tab no tab changes.
    expect(t.trace).toEqual(freshRead("a"));
  });

  it("gives up after eight reads and keeps the session", async () => {
    vi.useFakeTimers();
    const t = createAuthBackground({ signedInAs: authUser("a") });
    const user = t.logic.getCurrentUser();
    await vi.advanceTimersByTimeAsync(7 * 250);
    await expect(user).resolves.toBeNull();
    expect(t.trace.filter((entry) => entry === "user.profile a")).toHaveLength(
      9,
    );
    expect(t.trace.slice(-2)).toEqual(["cache.remove", "event null true"]);
  });

  it("initializes the account on the web callback route", async () => {
    vi.stubGlobal("window", { location: { pathname: "/auth", search: "" } });
    const t = createAuthBackground({
      isWebApp: true,
      signedInAs: authUser("a"),
      users: [userDoc("a")],
    });
    t.server.missingProfileReads = 2;
    await t.logic.getCurrentUser();
    expect(t.trace).toEqual([
      "user.profile a",
      "user.get a",
      "auth.refreshIdToken",
      expect.stringContaining('function.initialize-user {"userId":"a"'),
      ...freshRead("a"),
    ]);
  });

  it("initializes a subscription account before any profile read", async () => {
    vi.stubGlobal("window", { location: { pathname: "/auth/", search: "" } });
    const t = createAuthBackground({
      isWebApp: true,
      signedInAs: authUser("a", { providerId: "claude" }),
      users: [userDoc("a")],
    });
    t.server.session = session({ providerToken: "capability" });
    await t.logic.getCurrentUser();
    expect(t.trace).toEqual([
      "auth.refreshIdToken",
      expect.stringMatching(
        /^function\.initialize-user .*"providerId":"claude","providerToken":"capability"/,
      ),
      "aiRuntime.listConnections",
      ...freshRead("a"),
    ]);
  });

  it("signs a deleted account out", async () => {
    vi.stubGlobal("window", { location: { pathname: "/auth", search: "" } });
    const t = createAuthBackground({
      isWebApp: true,
      signedInAs: authUser("a"),
    });
    t.failures.set(
      "function.initialize-user",
      new Error("initialize-user: User not found"),
    );
    await expect(t.logic.getCurrentUser()).resolves.toBeNull();
    expect(t.trace.slice(4)).toEqual([
      "cache.remove",
      "auth.signOut",
      "log.error Failed to initialize user for auth session",
      "cache.remove",
      "event null false",
    ]);

    t.server.authUser = authUser("a");
    t.failures.set("auth.signOut", new Error("offline"));
    t.takeTrace();
    await t.logic.getCurrentUser();
    expect(t.trace.slice(4)).toEqual([
      "cache.remove",
      "auth.signOut",
      "log.error Failed to clear deleted-account auth session",
      "log.error Failed to initialize user for auth session",
      "cache.remove",
      "event null true",
    ]);
  });
});

describe("AuthBackgroundLogic profile hydration", () => {
  const entitlement = {
    status: "active",
    updatedAt: 1,
  } as unknown as NonNullable<UserDoc["entitlements"]>;

  it("reads the profile again only when it changed", async () => {
    const t = createAuthBackground({
      signedInAs: authUser("a"),
      users: [userDoc("a")],
    });
    await t.logic.hydrateCurrentUserProfile();
    const check = ["user.version a", "user.entitlement a"];
    t.takeTrace();
    await t.logic.hydrateCurrentUserProfile();
    expect(t.takeTrace()).toEqual(check);

    for (const change of [
      { betaChannel: true },
      { updated_at: 11 },
      { entitlements: entitlement },
      { entitlements: { ...entitlement, status: "past_due" } },
    ] as Partial<UserDoc>[]) {
      t.users.set("a", { ...t.users.get("a")!, ...change });
      const user = await t.logic.hydrateCurrentUserProfile();
      expect(user).toMatchObject(change);
      // The stored profile is checked again before the full read.
      expect(t.takeTrace()).toEqual([...check, ...check, ...freshRead("a")]);
    }
  });

  it("announces the stored profile when it is still current", async () => {
    const t = createAuthBackground({
      signedInAs: authUser("a"),
      cachedUser: userDoc("a"),
      users: [userDoc("a")],
    });
    expect((await t.logic.hydrateCurrentUserProfile())?.id).toBe("a");
    expect(t.trace).toEqual([
      "user.version a",
      "user.entitlement a",
      "event a true",
    ]);
  });

  it("refreshes from storage without an event", async () => {
    const t = createAuthBackground({
      signedInAs: authUser("a"),
      users: [userDoc("a")],
    });
    expect((await t.logic.refreshCurrentUser())?.id).toBe("a");
    expect(t.takeTrace()).toEqual(["user.profile a", "cache.set a"]);
    t.server.missingProfileReads = 2;
    expect((await t.logic.refreshCurrentUser())?.id).toBe("a");
    expect(t.trace).toEqual([
      "user.profile a",
      "user.get a",
      "user.version a",
      "user.entitlement a",
    ]);
  });
});

describe("AuthBackgroundLogic boot bundle", () => {
  it("applies the profile and announces only a change", async () => {
    const t = createAuthBackground({
      signedInAs: authUser("a"),
      users: [userDoc("a")],
    });
    const release = t.hold("user.bootBundle");
    const boot = t.logic.hydrateCurrentUserBootBundle();
    await settle();
    const waiting = t.logic.getCurrentUser();
    release();
    expect(await boot).toMatchObject({
      user: { id: "a" },
      publicProfile: null,
      libraryResources: { views: [] },
    });
    expect((await waiting)?.id).toBe("a");
    expect(t.takeTrace()).toEqual([
      "user.bootBundle",
      "cache.set a",
      "event a true",
    ]);
    await t.logic.hydrateCurrentUserBootBundle();
    expect(t.trace).toEqual(["user.bootBundle"]);
  });

  it("gives nothing without a session, a profile, or the same account", async () => {
    const t = createAuthBackground({ users: [userDoc("b")] });
    await expect(t.logic.hydrateCurrentUserBootBundle()).resolves.toBeNull();
    expect(t.trace).toEqual([]);
    t.server.authUser = authUser("a");
    await expect(t.logic.hydrateCurrentUserBootBundle()).resolves.toBeNull();
    const release = t.hold("user.bootBundle");
    const boot = t.logic.hydrateCurrentUserBootBundle();
    await settle();
    t.server.authUser = authUser("b");
    release();
    await expect(boot).resolves.toBeNull();
    expect(t.cachedUser()).toBeNull();
  });

  it("gives nothing on the callback route, and passes a failed read on", async () => {
    const options = { signedInAs: authUser("a"), users: [userDoc("a")] };
    const failing = createAuthBackground(options);
    failing.failures.set("user.bootBundle", new Error("offline"));
    await expect(failing.logic.hydrateCurrentUserBootBundle()).rejects.toThrow(
      "offline",
    );
    // The failed run is gone, so the regular read works.
    await settle();
    expect((await failing.logic.getCurrentUser())?.id).toBe("a");

    vi.stubGlobal("window", { location: { pathname: "/auth", search: "" } });
    const t = createAuthBackground({ ...options, isWebApp: true });
    await expect(t.logic.hydrateCurrentUserBootBundle()).resolves.toBeNull();
    expect(t.trace).toEqual([]);
  });
});
