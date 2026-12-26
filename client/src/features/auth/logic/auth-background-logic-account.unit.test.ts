import { afterEach, describe, expect, it, vi } from "vitest";
import { createInitialOnboardingPath } from "@app/common/features/core/utils/onboarding/onboarding-path";
import type { UserDoc } from "@app/common/features/users/types";
import {
  authUser,
  createAuthBackground,
  userDoc,
} from "../utils/test-auth-background";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const signedIn = () =>
  createAuthBackground({
    signedInAs: authUser("a"),
    users: [userDoc("a", { memexHandle: "handle" })],
  });

describe("AuthBackgroundLogic stored profile", () => {
  it("applies saved settings to the account that saved them", async () => {
    const t = createAuthBackground({
      signedInAs: authUser("a"),
      cachedUser: userDoc("a"),
    });
    const settings = { theme: "dark" } as unknown as NonNullable<
      UserDoc["settings"]
    >;
    await t.logic.updateCachedCurrentUserSettings({
      userId: "b",
      settings,
      isSave: true,
    });
    expect(t.trace).toEqual([]);
    await t.logic.updateCachedCurrentUserSettings({
      userId: "a",
      settings,
      isSave: true,
    });
    expect(t.trace).toEqual(["cache.set a"]);
    expect(t.cachedUser()?.settings).toBe(settings);
    expect((await t.logic.getCachedCurrentUser())?.settings).toBe(settings);
  });

  it("applies a saved onboarding path to the same account", async () => {
    const t = createAuthBackground({
      signedInAs: authUser("a"),
      cachedUser: userDoc("a"),
    });
    const path = createInitialOnboardingPath();
    await t.logic.updateCachedCurrentUserOnboardingPath(path, "b");
    expect(t.trace).toEqual([]);
    await t.logic.updateCachedCurrentUserOnboardingPath(path, "a");
    expect(t.cachedUser()?.onboardingPath).toBe(path);
    t.server.authUser = authUser("b");
    t.takeTrace();
    await t.logic.updateCachedCurrentUserOnboardingPath(path);
    expect(t.trace).toEqual([]);

    const empty = createAuthBackground({ signedInAs: authUser("a") });
    await empty.logic.updateCachedCurrentUserOnboardingPath(path);
    expect(empty.trace).toEqual([]);
  });

  it("reads the handle of the session's account", async () => {
    const t = signedIn();
    await expect(t.logic.getCurrentUserMemexHandle()).resolves.toEqual({
      userId: "a",
      memexHandle: "handle",
    });
    t.server.authUser = null;
    await expect(t.logic.getCurrentUserMemexHandle()).resolves.toBeNull();
  });

  it("stores the feedback sign-up and announces it", async () => {
    const t = signedIn();
    const user = await t.logic.markCurrentUserFeaturebaseSignedUp();
    expect(user?.featurebaseSignedUp).toBe(true);
    expect(t.takeTrace()).toEqual([
      "user.update a featurebaseSignedUp",
      "user.profile a",
      "cache.set a",
      "event a true",
    ]);
    // A full browser storage does not stop the announcement.
    t.failures.set("cache.set", new Error("full"));
    await t.logic.markCurrentUserFeaturebaseSignedUp();
    expect(t.trace.at(-1)).toBe("event a true");
    t.users.clear();
    await expect(
      t.logic.markCurrentUserFeaturebaseSignedUp(),
    ).resolves.toBeNull();
    t.server.authUser = null;
    await expect(t.logic.markCurrentUserFeaturebaseSignedUp()).rejects.toThrow(
      "Unauthorized",
    );
  });

  it("sends new entitlements to every tab, also when one tab fails", async () => {
    const t = createAuthBackground({
      signedInAs: authUser("a"),
      users: [userDoc("a")],
      tabs: [{ id: 1, windowId: 1 }, { windowId: 1 }, { id: 2, windowId: 1 }],
    });
    const entitlements = { status: "active" } as unknown as NonNullable<
      UserDoc["entitlements"]
    >;
    await t.logic.setCurrentUserEntitlements("a", entitlements);
    expect(t.trace).toEqual([]);

    await t.logic.getCurrentUser();
    t.takeTrace();
    t.failures.set("content.entitlements", new Error("closed"));
    await t.logic.setCurrentUserEntitlements("a", entitlements);
    expect(t.takeTrace()).toEqual([
      "cache.set a",
      "event a true",
      "content.entitlements 1 active",
      "content.entitlements 2 active",
    ]);
    expect((await t.logic.getCachedCurrentUser())?.entitlements).toBe(
      entitlements,
    );
    t.failures.set("tabs.query", new Error("no tabs"));
    await t.logic.setCurrentUserEntitlementsInMemory("a", null);
    expect(t.trace).toEqual(["cache.set a", "event a true"]);
    expect(
      (await t.logic.getCachedCurrentUser())?.entitlements,
    ).toBeUndefined();
  });

  it("clears the profile after the account is deleted", async () => {
    const t = signedIn();
    await t.logic.getCurrentUser();
    t.takeTrace();
    t.failures.set("function.delete-user-account", new Error("offline"));
    await expect(t.logic.deleteAccount({ userId: "a" })).rejects.toThrow(
      "offline",
    );
    expect(t.cachedUser()?.id).toBe("a");
    t.failures.clear();
    await t.logic.deleteAccount({ userId: "a" });
    expect(t.trace.slice(1)).toEqual([
      'function.delete-user-account {} {"accessToken":"access"}',
      "cache.remove",
    ]);
  });
});

describe("AuthBackgroundLogic server functions", () => {
  it("calls the migration and the bot dashboard with their own access", async () => {
    const t = createAuthBackground();
    const { remoteInterface } = t.logic;
    const token = { firebaseIdToken: "token" };
    await remoteInterface.preflightSelfServeMigration(token);
    await remoteInterface.startSelfServeMigration(token);
    await remoteInterface.getSelfServeMigrationStatus();
    await remoteInterface.dismissSelfServeMigration();
    await t.logic.resolveTwitterBotDashboardViewer({ tid: "handle" });
    const migration = "function.self-serve-user-data-migration";
    expect(t.trace).toEqual([
      `${migration} {"action":"preflight","firebaseIdToken":"token"} {"skipJwtCheck":true}`,
      `${migration} {"action":"start","firebaseIdToken":"token"}`,
      `${migration} {"action":"status"} {"signal":{}}`,
      `${migration} {"action":"dismiss"}`,
      'function.resolve-twitter-bot-dashboard-viewer {"tid":"handle"} {"skipJwtCheck":true}',
    ]);
  });
});

describe("AuthBackgroundLogic X sync connect", () => {
  const stubTopWindow = () => {
    const page = { top: null as unknown, self: null as unknown };
    page.top = page.self = page;
    vi.stubGlobal("window", page);
    return page;
  };
  const tokens = "#provider_token=x&provider_refresh_token=r";

  it("keeps the token of a connect that this tab started, once", async () => {
    stubTopWindow();
    const { remoteInterface: auth } = createAuthBackground().logic;
    const id = await auth.startXSyncConnect({ userId: "a" });
    expect(id).toBe("ab".repeat(32));
    const search = `?xSyncConnect=1&xSyncConnectId=${id}`;
    await auth.storeXSyncConnectProviderTokenFromUrl({ search, hash: tokens });
    const stored = { providerToken: "x", providerRefreshToken: "r" };
    await expect(
      auth.consumeXSyncConnectProviderToken({ userId: "a" }),
    ).resolves.toEqual(stored);
    await expect(
      auth.consumeXSyncConnectProviderToken({ userId: "a" }),
    ).resolves.toBeNull();
    // The connect request is used up too.
    await auth.storeXSyncConnectProviderTokenFromUrl({ search, hash: tokens });
    await expect(
      auth.consumeXSyncConnectProviderToken({ userId: "a" }),
    ).resolves.toBeNull();
  });

  it("refuses a token that nobody asked for", async () => {
    const page = stubTopWindow();
    const { logic } = createAuthBackground();
    const id = await logic.startXSyncConnect({ userId: "a" });
    const store = (search: string, hash = tokens) =>
      logic.storeXSyncConnectProviderTokenFromUrl({ search, hash });
    const right = `?xSyncConnect=1&xSyncConnectId=${id}`;
    await store("?xSyncConnect=1&xSyncConnectId=other");
    await store(`?xSyncConnectId=${id}`);
    await store(right, "");
    page.top = {};
    await store(right);
    await expect(
      logic.consumeXSyncConnectProviderToken({ userId: "a" }),
    ).resolves.toBeNull();
    // None of these used the request up.
    page.top = page;
    await store(right);
    await expect(
      logic.consumeXSyncConnectProviderToken({ userId: "a" }),
    ).resolves.not.toBeNull();
  });

  it("lets the request end after ten minutes and the token after two", async () => {
    stubTopWindow();
    vi.useFakeTimers({ toFake: ["Date"] });
    const { logic } = createAuthBackground();
    const connect = async (waitMs: number) => {
      const id = await logic.startXSyncConnect({ userId: "a" });
      vi.setSystemTime(Date.now() + waitMs);
      await logic.storeXSyncConnectProviderToken({
        search: `?xSyncConnect=1&xSyncConnectId=${id}`,
        providerToken: " x ",
      });
    };
    await connect(10 * 60_000);
    await expect(
      logic.consumeXSyncConnectProviderToken({ userId: "a" }),
    ).resolves.toBeNull();
    await connect(10 * 60_000 - 1);
    vi.setSystemTime(Date.now() + 2 * 60_000);
    await expect(
      logic.consumeXSyncConnectProviderToken({ userId: "a" }),
    ).resolves.toEqual({
      providerToken: "x",
      providerRefreshToken: null,
    });
    await connect(0);
    vi.setSystemTime(Date.now() + 2 * 60_000 + 1);
    await expect(
      logic.consumeXSyncConnectProviderToken({ userId: "a" }),
    ).resolves.toBeNull();
  });

  it("refuses a token that belongs to another account", async () => {
    stubTopWindow();
    const { remoteInterface: auth } = createAuthBackground().logic;
    const id = await auth.startXSyncConnect({ userId: "a" });
    await auth.storeXSyncConnectProviderTokenFromUrl({
      search: `?xSyncConnect=1&xSyncConnectId=${id}`,
      hash: tokens,
    });
    await expect(
      auth.consumeXSyncConnectProviderToken({ userId: "b" }),
    ).resolves.toBeNull();
  });

  it("does not start without session storage", async () => {
    const { logic } = createAuthBackground({ hasSessionStorage: false });
    await expect(logic.startXSyncConnect({ userId: "a" })).rejects.toThrow(
      "X sync needs session storage.",
    );
  });

  it("shows the claim notice one time", async () => {
    const { remoteInterface: auth } = createAuthBackground().logic;
    const notice = { kind: "claimed", displayName: "Name" } as const;
    await auth.storeTwitterClaimDashboardNotice(notice);
    await expect(auth.consumeTwitterClaimDashboardNotice()).resolves.toEqual(
      notice,
    );
    await expect(auth.consumeTwitterClaimDashboardNotice()).resolves.toBeNull();
  });
});
